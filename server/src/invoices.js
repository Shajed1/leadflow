import { Router } from 'express';
import { z } from 'zod';
import mongoose from 'mongoose';
import { Invoice, InvoiceCounter, Lead, Payment, Settings } from './models.js';
import { auth, role, stepUp } from './auth.js';
import { v, rl, audit, notify } from './security.js';
import { generateInvoicePdf, fmtMoney } from './invoicePdf.js';

const r = Router();
const idStr = z.string().regex(/^[a-f\d]{24}$/i);
const oid = z.object({ id: idStr });
const D = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const METHODS = ['Bank transfer', 'Apple Pay', 'Payoneer', 'PayPal', 'Other'];

// DENY-by-default: only admins can access invoices
r.use(auth, role('admin'));

export async function nextInvoiceNumber() {
  const year = new Date().getFullYear();
  const key = `INV-${year}`;
  const c = await InvoiceCounter.findOneAndUpdate(
    { key },
    { $inc: { seq: 1 } },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
  return `${key}-${String(c.seq).padStart(4, '0')}`;
}

// Request / Create an Invoice for an installment
r.post(
  '/',
  rl(30),
  v(
    z
      .object({
        leadId: idStr,
        amountDueCents: z.number().int().min(1).max(1e9),
        dueDate: D,
        requestedMethod: z.enum(METHODS).default('Bank transfer'),
        notes: z.string().max(1000).optional()
      })
      .strict()
  ),
  async (q, s) => {
    const { leadId, amountDueCents, dueDate, requestedMethod, notes } = q.body;
    const lead = await Lead.findOne({ _id: leadId, deleted: false }).select(
      '+feeCents +paidCents +payStatus'
    );
    if (!lead) return s.status(404).json({ error: 'Lead not found' });
    if (lead.status !== 'passed')
      return s.status(400).json({ error: 'Only passed leads can have invoices requested' });

    const remaining = Math.max(0, (lead.feeCents || 0) - (lead.paidCents || 0));
    if (amountDueCents > remaining) {
      return s
        .status(400)
        .json({ error: `Amount due (${fmtMoney(amountDueCents, lead.currency)}) cannot exceed remaining balance (${fmtMoney(remaining, lead.currency)})` });
    }

    // Single open invoice rule per lead
    const openExists = await Invoice.exists({
      lead: lead.id,
      voided: false,
      status: mongoose.trusted({ $in: ['requested', 'partial'] })
    });
    if (openExists) {
      return s
        .status(409)
        .json({ error: 'An open invoice already exists for this lead. Pay or void it first.' });
    }

    const settings = (await Settings.findOne({ key: 'main' })) || {};
    const number = await nextInvoiceNumber();

    const inv = await Invoice.create({
      number,
      lead: lead.id,
      type: 'request',
      status: 'requested',
      currency: lead.currency || 'CAD',
      totalFeeCents: lead.feeCents || 0,
      amountDueCents,
      paidCents: 0,
      alreadyPaidCents: lead.paidCents || 0,
      dueDate,
      requestedMethod,
      notes: notes || `Installment payment for ${lead.company}`,
      createdBy: q.user.id,
      approvedBy: q.user.id,
      clientSnapshot: {
        company: lead.company,
        contact: lead.contact,
        jobTitle: lead.jobTitle,
        phone: lead.phone,
        email: lead.email,
        address: lead.address,
        country: lead.country
      },
      companySnapshot: {
        legalName: settings.companyLegalName,
        address: settings.companyAddress,
        email: settings.companyEmail,
        phone: settings.companyPhone,
        website: settings.companyWebsite,
        taxNumber: settings.taxNumber,
        taxLabel: settings.taxLabel,
        taxRatePct: settings.taxRatePct,
        issuedBy: settings.issuedBy
      }
    });

    lead.log.push({
      by: q.user.name,
      text: `Invoice ${number} requested for ${fmtMoney(amountDueCents, lead.currency)}`
    });
    await lead.save();

    await audit(q, 'invoice_requested', inv.id, {
      number,
      amountDueCents,
      lead: lead.id
    });

    s.status(201).json({ invoice: inv });
  }
);

// Create or return Final Paid Invoice for a fully paid lead
r.post(
  '/final',
  rl(30),
  v(z.object({ leadId: idStr }).strict()),
  async (q, s) => {
    const lead = await Lead.findOne({ _id: q.body.leadId, deleted: false }).select(
      '+feeCents +paidCents +payStatus'
    );
    if (!lead) return s.status(404).json({ error: 'Lead not found' });
    if (lead.status !== 'passed')
      return s.status(400).json({ error: 'Only passed leads can have final invoices' });
    if ((lead.paidCents || 0) < (lead.feeCents || 0) || !lead.feeCents)
      return s.status(400).json({ error: 'Lead is not fully paid yet' });

    // If final invoice already exists, return it
    const existing = await Invoice.findOne({
      lead: lead.id,
      type: 'final',
      voided: false
    });
    if (existing) return s.json({ invoice: existing });

    const settings = (await Settings.findOne({ key: 'main' })) || {};
    const number = await nextInvoiceNumber();

    const inv = await Invoice.create({
      number,
      lead: lead.id,
      type: 'final',
      status: 'paid',
      currency: lead.currency || 'CAD',
      totalFeeCents: lead.feeCents,
      amountDueCents: lead.feeCents,
      paidCents: lead.paidCents,
      dueDate: new Date().toISOString().slice(0, 10),
      requestedMethod: 'Other',
      notes: `Final paid invoice for ${lead.company} project`,
      createdBy: q.user.id,
      approvedBy: q.user.id,
      clientSnapshot: {
        company: lead.company,
        contact: lead.contact,
        jobTitle: lead.jobTitle,
        phone: lead.phone,
        email: lead.email,
        address: lead.address,
        country: lead.country
      },
      companySnapshot: {
        legalName: settings.companyLegalName,
        address: settings.companyAddress,
        email: settings.companyEmail,
        phone: settings.companyPhone,
        website: settings.companyWebsite,
        taxNumber: settings.taxNumber,
        taxLabel: settings.taxLabel,
        taxRatePct: settings.taxRatePct,
        issuedBy: settings.issuedBy
      }
    });

    lead.log.push({ by: q.user.name, text: `Final invoice ${number} generated` });
    await lead.save();

    await audit(q, 'invoice_issued', inv.id, { number, type: 'final' });
    s.status(201).json({ invoice: inv });
  }
);

// Generate receipt/invoice from an existing payment
r.post(
  '/from-payment/:pid',
  rl(30),
  v(z.object({ pid: idStr }), 'params'),
  async (q, s) => {
    const payment = await Payment.findById(q.params.pid);
    if (!payment || payment.voided)
      return s.status(404).json({ error: 'Payment not found or voided' });

    if (payment.invoice) {
      const existing = await Invoice.findById(payment.invoice);
      if (existing && !existing.voided) return s.json({ invoice: existing });
    }

    const lead = await Lead.findOne({ _id: payment.lead, deleted: false }).select(
      '+feeCents +paidCents +payStatus'
    );
    if (!lead) return s.status(404).json({ error: 'Lead not found' });

    const settings = (await Settings.findOne({ key: 'main' })) || {};
    const number = await nextInvoiceNumber();

    const priorPays = await Payment.aggregate([
      { $match: { lead: lead._id, voided: false, createdAt: { $lt: payment.createdAt } } },
      { $group: { _id: null, t: { $sum: '$amountCents' } } }
    ]);
    const priorPaid = priorPays[0]?.t || 0;

    const inv = await Invoice.create({
      number,
      lead: lead.id,
      type: 'request',
      status: 'paid',
      currency: lead.currency || 'CAD',
      totalFeeCents: lead.feeCents || payment.amountCents,
      amountDueCents: payment.amountCents,
      paidCents: payment.amountCents,
      alreadyPaidCents: priorPaid,
      dueDate: payment.date,
      requestedMethod: payment.method || 'Other',
      notes: `Payment receipt for ${payment.note || lead.company}`,
      createdBy: q.user.id,
      approvedBy: q.user.id,
      clientSnapshot: {
        company: lead.company,
        contact: lead.contact,
        jobTitle: lead.jobTitle,
        phone: lead.phone,
        email: lead.email,
        address: lead.address,
        country: lead.country
      },
      companySnapshot: {
        legalName: settings.companyLegalName,
        address: settings.companyAddress,
        email: settings.companyEmail,
        phone: settings.companyPhone,
        website: settings.companyWebsite,
        taxNumber: settings.taxNumber,
        taxLabel: settings.taxLabel,
        taxRatePct: settings.taxRatePct,
        issuedBy: settings.issuedBy
      }
    });

    payment.invoice = inv._id;
    await payment.save();

    await audit(q, 'invoice_issued', inv.id, { number, fromPayment: payment.id });
    s.status(201).json({ invoice: inv });
  }
);

// List invoices with pagination, filtering & search
r.get(
  '/',
  v(
    z
      .object({
        status: z.enum(['requested', 'partial', 'paid', 'void']).optional(),
        lead: idStr.optional(),
        q: z.string().max(80).optional(),
        page: z.coerce.number().int().min(1).max(1000).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(25)
      })
      .strict(),
    'query'
  ),
  async (q, s) => {
    const { status, lead, q: text, page, limit } = q.query;
    const f = {};
    if (status) f.status = status;
    if (lead) f.lead = lead;
    if (text) {
      const re = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      f.$or = [
        { number: re },
        { 'clientSnapshot.company': re },
        { 'clientSnapshot.contact': re },
        { notes: re }
      ];
    }

    const [items, total] = await Promise.all([
      Invoice.find(f)
        .sort('-createdAt')
        .skip((page - 1) * limit)
        .limit(limit)
        .populate('lead', 'company contact phone email feeCents paidCents payStatus currency')
        .populate('approvedBy', 'name')
        .populate('createdBy', 'name'),
      Invoice.countDocuments(f)
    ]);

    s.json({ invoices: items, total, page, limit });
  }
);

// Invoices for a specific lead
r.get(
  '/lead/:id',
  v(oid, 'params'),
  async (q, s) => {
    const items = await Invoice.find({ lead: q.params.id })
      .sort('-createdAt')
      .populate('approvedBy', 'name')
      .populate('createdBy', 'name');
    s.json({ invoices: items });
  }
);

// Single invoice details
r.get('/:id', v(oid, 'params'), async (q, s) => {
  const inv = await Invoice.findById(q.params.id)
    .populate('lead', 'company contact phone email feeCents paidCents payStatus currency')
    .populate('approvedBy', 'name')
    .populate('createdBy', 'name');
  if (!inv) return s.sendStatus(404);
  s.json({ invoice: inv });
});

// Download PDF
r.get('/:id/pdf', rl(60), v(oid, 'params'), async (q, s) => {
  const inv = await Invoice.findById(q.params.id);
  if (!inv) return s.sendStatus(404);

  const [payments, settings, lead] = await Promise.all([
    Payment.find({
      lead: inv.lead,
      voided: false
    }).sort('date'),
    Settings.findOne({ key: 'main' }),
    Lead.findById(inv.lead).select('+feeCents +paidCents +payStatus')
  ]);

  const pdfBuf = await generateInvoicePdf({ invoice: inv, payments, settings, lead });

  const safeNum = String(inv.number).replace(/[^a-zA-Z0-9_-]/g, '_');
  await audit(q, 'invoice_downloaded', inv.id, { number: inv.number });

  s.setHeader('Content-Type', 'application/pdf');
  s.setHeader('Content-Disposition', `attachment; filename="Invoice-${safeNum}.pdf"`);
  s.setHeader('Cache-Control', 'no-store');
  s.send(pdfBuf);
});

// Void an invoice (requires stepUp password confirmation)
r.post(
  '/:id/void',
  rl(30),
  stepUp,
  v(oid, 'params'),
  v(z.object({ reason: z.string().min(3).max(300) }).strict()),
  async (q, s) => {
    const inv = await Invoice.findById(q.params.id);
    if (!inv || inv.voided)
      return s.status(404).json({ error: 'Invoice not found or already voided' });

    inv.voided = true;
    inv.status = 'void';
    inv.voidReason = q.body.reason;
    inv.voidedBy = q.user.id;
    inv.voidedAt = new Date();
    await inv.save();

    // Detach any payments pointing to this voided invoice
    await Payment.updateMany({ invoice: inv.id }, { $unset: { invoice: 1 } });

    // Recalculate lead
    const lead = await Lead.findById(inv.lead).select('+feeCents +paidCents +payStatus');
    if (lead) {
      lead.log.push({
        by: q.user.name,
        text: `Invoice ${inv.number} voided: ${q.body.reason}`
      });
      await lead.save();
    }

    await audit(q, 'invoice_voided', inv.id, {
      number: inv.number,
      reason: q.body.reason
    });
    notify('admins', `Invoice ${inv.number} voided by ${q.user.name}: ${q.body.reason}`);

    s.json({ ok: true, invoice: inv });
  }
);

export default r;
