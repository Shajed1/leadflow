import crypto from 'crypto';
import mongoose from 'mongoose';
import {
  Lead,
  Payment,
  Invoice,
  CopilotPendingAction,
  Settings,
  AuditLog,
  User,
  Attendance,
  CallLog
} from '../models.js';
import { fmtMoney } from '../invoicePdf.js';

const ALLOWED_NAV_ROUTES = [
  '',
  'leads',
  'invoices',
  'agents',
  'sheets',
  'new',
  'pay',
  'delivered',
  'reports',
  'audit',
  'settings',
  'security'
];

/**
 * Returns today's date formatted as YYYY-MM-DD in the Asia/Dhaka timezone
 */
export function getDhakaToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(new Date());
}

/**
 * Normalizes attendance status string to 'P', 'L', or 'A'
 */
export function normalizeAttendanceStatus(status) {
  if (!status) return null;
  const s = String(status).trim().toLowerCase();
  if (s === 'p' || s === 'present') return 'P';
  if (s === 'l' || s === 'late') return 'L';
  if (s === 'a' || s === 'absent') return 'A';
  return null;
}

/**
 * Formats attendance code into readable label
 */
export function attendanceStatusLabel(code) {
  switch (code) {
    case 'P': return 'Present';
    case 'L': return 'Late';
    case 'A': return 'Absent';
    default: return code || 'Not Marked';
  }
}

/**
 * Resolves an agent query (ID, @username, or display name) to an immutable User record.
 * Handles exact matches, partial matches, and ambiguities safely without guessing.
 */
export async function resolveAgent(query) {
  if (!query || typeof query !== 'string') {
    return { resolved: false, error: 'Agent identifier (name or username) is required.' };
  }

  const raw = query.trim();

  // 1. Check if 24-char ObjectId
  if (/^[a-f\d]{24}$/i.test(raw)) {
    const byId = await User.findOne({ _id: raw, role: 'agent' });
    if (byId) return { resolved: true, agent: byId };
  }

  // 2. Check exact username (strip optional leading '@')
  const cleanUsername = raw.replace(/^@/, '').toLowerCase();
  const byUsername = await User.findOne({ username: cleanUsername, role: 'agent' });
  if (byUsername) return { resolved: true, agent: byUsername };

  // 3. Check exact display name (case-insensitive)
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const exactNames = await User.find({
    name: new RegExp(`^${escaped}$`, 'i'),
    role: 'agent'
  });
  if (exactNames.length === 1) return { resolved: true, agent: exactNames[0] };
  if (exactNames.length > 1) {
    return {
      resolved: false,
      ambiguous: true,
      message: `Found multiple agents named "${raw}". Please clarify by username:`,
      candidates: exactNames.map(a => ({
        id: String(a._id),
        name: a.name,
        username: `@${a.username}`
      }))
    };
  }

  // 4. Check partial name or username matches
  const re = new RegExp(escaped, 'i');
  const candidates = await User.find({
    role: 'agent',
    $or: [{ name: re }, { username: re }]
  }).limit(5);

  if (candidates.length === 1) {
    return { resolved: true, agent: candidates[0] };
  }

  if (candidates.length > 1) {
    return {
      resolved: false,
      ambiguous: true,
      message: `Found multiple agents matching "${raw}". Please clarify by username:`,
      candidates: candidates.map(a => ({
        id: String(a._id),
        name: a.name,
        username: `@${a.username}`
      }))
    };
  }

  return {
    resolved: false,
    notFound: true,
    error: `No agent found matching "${raw}".`
  };
}

/**
 * Resolves a lead/client query (ID or company name) to an immutable Lead record.
 * Handles exact matches, partial matches, and ambiguities safely without guessing.
 */
export async function resolveLead(query) {
  if (!query || typeof query !== 'string') {
    return { resolved: false, error: 'Lead ID or company name is required.' };
  }

  const raw = query.trim();

  // 1. Check if 24-char ObjectId
  if (/^[a-f\d]{24}$/i.test(raw)) {
    const byId = await Lead.findOne({ _id: raw, deleted: false }).select('+feeCents +paidCents +payStatus');
    if (byId) return { resolved: true, lead: byId };
  }

  // 2. Check exact company name (case-insensitive)
  const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const byExactCompany = await Lead.findOne({
    company: new RegExp(`^${escaped}$`, 'i'),
    deleted: false
  }).select('+feeCents +paidCents +payStatus');
  if (byExactCompany) return { resolved: true, lead: byExactCompany };

  // 3. Check partial company or contact name
  const re = new RegExp(escaped, 'i');
  const candidates = await Lead.find({
    deleted: false,
    $or: [{ company: re }, { contact: re }]
  }).limit(5).select('+feeCents +paidCents +payStatus');

  if (candidates.length === 1) {
    return { resolved: true, lead: candidates[0] };
  }

  if (candidates.length > 1) {
    return {
      resolved: false,
      ambiguous: true,
      message: `Found multiple clients/leads matching "${raw}". Please specify which one:`,
      candidates: candidates.map(l => ({
        id: String(l._id),
        company: l.company,
        contact: l.contact,
        status: l.status
      }))
    };
  }

  return {
    resolved: false,
    notFound: true,
    error: `No client or lead matching "${raw}" found.`
  };
}

export const TOOL_DEFINITIONS = [
  {
    name: 'searchLeads',
    description: 'Search CRM leads by company name, contact person, or phone number with optional status filters.',
    parameters: {
      type: 'object',
      properties: {
        q: { type: 'string', description: 'Search term for company, contact, or phone' },
        status: { type: 'string', enum: ['pending', 'passed', 'failed', 'follow_up'], description: 'Filter by lead status' },
        payStatus: { type: 'string', enum: ['unpaid', 'partial', 'paid'], description: 'Filter by payment status' },
        limit: { type: 'number', description: 'Maximum number of results to return (1-20, default 10)' }
      }
    }
  },
  {
    name: 'getLeadDetails',
    description: 'Get full verified details of a specific lead by ID or exact company name.',
    parameters: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: '24-character hexadecimal MongoDB ID of the lead' },
        company: { type: 'string', description: 'Company name if ID is not known' }
      }
    }
  },
  {
    name: 'getPaymentSummary',
    description: 'Get verified financial and payment information for a client/company (total contract fee, amount paid to date, remaining balance, and invoice status).',
    parameters: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'Lead MongoDB ID' },
        company: { type: 'string', description: 'Company name to search for payment details' }
      }
    }
  },
  {
    name: 'getPendingInvoices',
    description: 'List open, requested, partial, or all invoices with amounts due, dates, and client details.',
    parameters: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'Optional lead ID filter' },
        company: { type: 'string', description: 'Optional company name filter' },
        status: { type: 'string', enum: ['open', 'pending', 'all', 'requested', 'partial', 'paid', 'void'], description: 'Invoice status filter (default: open/unpaid)' }
      }
    }
  },
  {
    name: 'getInvoiceDetails',
    description: 'Get full details of an invoice by invoice number (e.g. INV-2026-0001) or MongoDB ID.',
    parameters: {
      type: 'object',
      properties: {
        number: { type: 'string', description: 'Invoice number, e.g. INV-2026-0001' },
        invoiceId: { type: 'string', description: '24-character invoice ID' }
      }
    }
  },
  {
    name: 'getDashboardSummary',
    description: 'Get aggregate CRM metrics: total leads, passed, pending, follow-up, total revenue collected, and outstanding balance.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'getFollowUpLeads',
    description: 'Get leads that require follow-up today or on a specific date.',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date in YYYY-MM-DD format (defaults to today)' }
      }
    }
  },
  {
    name: 'getAgentList',
    description: 'Get a list of all active sales agents in the CRM with their usernames and monthly targets.',
    parameters: {
      type: 'object',
      properties: {}
    }
  },
  {
    name: 'getAgentAttendance',
    description: 'Get attendance status (Present, Late, Absent, or Not Marked) for a specific agent on today or a specific date.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Agent name, @username (e.g. @shajed123456 or james), or MongoDB ID' },
        date: { type: 'string', description: 'Date in YYYY-MM-DD format (defaults to today in Asia/Dhaka)' }
      },
      required: ['agent']
    }
  },
  {
    name: 'getAgentAttendanceHistory',
    description: 'Get attendance history and summary counts (Present, Late, Absent) for an agent over the last N days.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Agent name, @username (e.g. @shajed123456 or james), or MongoDB ID' },
        days: { type: 'number', description: 'Number of past days to inspect (default 14, max 60)' },
        toDate: { type: 'string', description: 'End date in YYYY-MM-DD format (defaults to today)' }
      },
      required: ['agent']
    }
  },
  {
    name: 'draftMarkAttendance',
    description: 'Prepare attendance recording for an agent (Present, Late, Absent) requiring Super Admin confirmation before writing to MongoDB.',
    parameters: {
      type: 'object',
      properties: {
        agent: { type: 'string', description: 'Agent display name, @username (e.g. @shajed123456 or james), or ID' },
        status: { type: 'string', enum: ['Present', 'Late', 'Absent', 'P', 'L', 'A'], description: 'Attendance status to mark' },
        date: { type: 'string', description: 'Date in YYYY-MM-DD format (defaults to today in Asia/Dhaka)' }
      },
      required: ['agent', 'status']
    }
  },
  {
    name: 'draftCreateInvoice',
    description: 'Prepare an invoice for a client for Super Admin review and confirmation before inserting into MongoDB.',
    parameters: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Client company name (e.g. Jacob Roofing)' },
        leadId: { type: 'string', description: 'Client Lead ID if known' },
        amountDueCents: { type: 'number', description: 'Invoice amount in cents (e.g. 50000 for $500)' },
        amountDue: { type: 'number', description: 'Invoice amount in dollars (e.g. 500 for $500)' },
        dueDate: { type: 'string', description: 'Due date in YYYY-MM-DD format (default: 7 days from today)' },
        requestedMethod: { type: 'string', enum: ['Bank transfer', 'Apple Pay', 'Payoneer', 'PayPal', 'Other'], description: 'Payment method requested' },
        notes: { type: 'string', description: 'Invoice memo or notes' }
      }
    }
  },
  {
    name: 'draftRecordPayment',
    description: 'Prepare a payment record for a client for Super Admin review and confirmation before persisting to MongoDB.',
    parameters: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Client company name (e.g. Jacob Roofing)' },
        leadId: { type: 'string', description: 'Client Lead ID if known' },
        amountCents: { type: 'number', description: 'Payment amount in integer cents (e.g. 50000 for $500)' },
        amount: { type: 'number', description: 'Payment amount in dollars (e.g. 500 for $500)' },
        date: { type: 'string', description: 'Date received in YYYY-MM-DD format (default: today)' },
        method: { type: 'string', enum: ['Bank transfer', 'Apple Pay', 'Payoneer', 'PayPal', 'Other'], description: 'Payment method received' },
        reference: { type: 'string', description: 'Transaction reference or confirmation ID' },
        note: { type: 'string', description: 'Internal payment note' },
        invoiceId: { type: 'string', description: 'Specific invoice ID to link payment to (optional)' },
        confirmOver: { type: 'boolean', description: 'Set to true if payment intentionally exceeds total project fee' }
      }
    }
  },
  {
    name: 'draftLead',
    description: 'Prepare a new lead draft for Super Admin review and confirmation before inserting into MongoDB.',
    parameters: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company or business name (required)' },
        contact: { type: 'string', description: 'Contact person name (required)' },
        phone: { type: 'string', description: 'Phone number in international format, e.g. +14165550123 or +8801700000000 (required)' },
        jobTitle: { type: 'string', description: 'Job title, e.g. Owner, Director, Manager' },
        email: { type: 'string', description: 'Email address' },
        address: { type: 'string', description: 'Street address or location (required)' },
        country: { type: 'string', enum: ['Canada', 'Australia', 'New Zealand', 'Bangladesh', 'Other'], description: 'Country' },
        currency: { type: 'string', enum: ['CAD', 'AUD', 'NZD', 'BDT', 'USD'], description: 'Currency code' },
        feeCents: { type: 'number', description: 'Total agreed or estimated project fee in integer cents (e.g. 500000 for 5,000)' },
        meetingDate: { type: 'string', description: 'Meeting date in YYYY-MM-DD format' },
        meetingTime: { type: 'string', description: 'Meeting time in HH:MM format (24-hour)' },
        notes: { type: 'string', description: 'Service requirements or project notes' }
      },
      required: ['company', 'contact']
    }
  },
  {
    name: 'draftUpdateLeadStatus',
    description: 'Prepare a status change for a lead (e.g., mark as passed, failed, or follow-up) for Super Admin confirmation.',
    parameters: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'MongoDB ID of the lead (required)' },
        status: { type: 'string', enum: ['pending', 'passed', 'failed', 'follow_up'], description: 'New status (required)' },
        followUpDate: { type: 'string', description: 'Required if status is follow_up (YYYY-MM-DD)' },
        reason: { type: 'string', description: 'Reason for status change' }
      },
      required: ['leadId', 'status']
    }
  },
  {
    name: 'getDailyCallSummary',
    description: 'Get summary of outbound call outcomes recorded by agents for a given date.',
    parameters: {
      type: 'object',
      properties: {
        date: { type: 'string', description: 'Date in YYYY-MM-DD format (defaults to today)' }
      }
    }
  },
  {
    name: 'getRecentAuditLogs',
    description: 'Get recent Super Admin and CRM audit log records.',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: 'Number of logs to retrieve (1-50, default 10)' }
      }
    }
  },
  {
    name: 'navigateDashboard',
    description: 'Guide or navigate the Super Admin dashboard to an authorized page or record.',
    parameters: {
      type: 'object',
      properties: {
        targetRoute: {
          type: 'string',
          enum: ALLOWED_NAV_ROUTES,
          description: 'Dashboard route to navigate to (e.g. "leads", "pay", "invoices", "agents", "settings", "delivered")'
        },
        searchQuery: { type: 'string', description: 'Optional search filter to apply on the target page' }
      },
      required: ['targetRoute']
    }
  }
];

// Server-side Tool Execution Handlers
export async function executeTool(name, args = {}, context = {}) {
  const user = context?.user;
  switch (name) {
    case 'searchLeads': {
      const limit = Math.min(Math.max(1, Number(args.limit) || 10), 20);
      const query = { deleted: false };

      if (args.status) query.status = args.status;
      if (args.payStatus) query.payStatus = args.payStatus;

      if (args.q && typeof args.q === 'string' && args.q.trim()) {
        const escaped = args.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const re = new RegExp(escaped, 'i');
        query.$or = [{ company: re }, { contact: re }, { phone: re }];
      }

      const leads = await Lead.find(query)
        .sort('-createdAt')
        .limit(limit)
        .select('+feeCents +paidCents +payStatus company contact phone email country currency status payStatus feeCents paidCents meetingDate')
        .populate('agent', 'name')
        .lean();

      return {
        count: leads.length,
        leads: leads.map(l => ({
          id: String(l._id),
          company: l.company,
          contact: l.contact,
          phone: l.phone,
          email: l.email || '',
          country: l.country,
          currency: l.currency,
          status: l.status,
          payStatus: l.payStatus,
          fee: fmtMoney(l.feeCents || 0, l.currency),
          paid: fmtMoney(l.paidCents || 0, l.currency),
          agent: l.agent?.name || 'Unassigned',
          meetingDate: l.meetingDate
        }))
      };
    }

    case 'getLeadDetails': {
      let leadRes;
      if (args.leadId && /^[a-f\d]{24}$/i.test(args.leadId)) {
        leadRes = await resolveLead(args.leadId);
      } else if (args.company) {
        leadRes = await resolveLead(args.company);
      }

      if (!leadRes || !leadRes.resolved) {
        return leadRes || { found: false, error: 'Lead not found in CRM.' };
      }

      const lead = await Lead.findById(leadRes.lead._id)
        .select('+feeCents +paidCents +payStatus +adminNotes')
        .populate('agent', 'name username')
        .populate('reviewedBy', 'name');

      return {
        found: true,
        lead: {
          id: String(lead._id),
          company: lead.company,
          contact: lead.contact,
          jobTitle: lead.jobTitle,
          phone: lead.phone,
          email: lead.email || '',
          address: lead.address,
          country: lead.country,
          currency: lead.currency,
          status: lead.status,
          payStatus: lead.payStatus,
          fee: fmtMoney(lead.feeCents || 0, lead.currency),
          paid: fmtMoney(lead.paidCents || 0, lead.currency),
          meetingDate: lead.meetingDate,
          meetingTime: lead.meetingTime,
          agent: lead.agent ? `${lead.agent.name} (@${lead.agent.username})` : 'Unassigned',
          notes: lead.notes || '',
          followUpDate: lead.followUpDate || null,
          followUpReason: lead.followUpReason || null
        }
      };
    }

    case 'getPaymentSummary': {
      const query = args.company || args.leadId;
      if (!query) {
        return { error: 'Company name or lead ID is required to look up payment summary.' };
      }

      const leadRes = await resolveLead(query);
      if (!leadRes.resolved) return leadRes;
      const lead = leadRes.lead;

      const cur = lead.currency || 'CAD';
      const [payments, invoices] = await Promise.all([
        Payment.find({ lead: lead._id, voided: false }).sort('-date').lean(),
        Invoice.find({ lead: lead._id, voided: false }).sort('-createdAt').lean()
      ]);

      const totalFee = lead.feeCents || 0;
      const totalPaid = payments.reduce((sum, p) => sum + (p.amountCents || 0), 0);
      const remainingBalance = Math.max(0, totalFee - totalPaid);

      return {
        found: true,
        company: lead.company,
        currency: cur,
        financialSummary: {
          totalContractFee: fmtMoney(totalFee, cur),
          totalPaidToDate: fmtMoney(totalPaid, cur),
          remainingBalance: fmtMoney(remainingBalance, cur),
          paymentStatus: lead.payStatus || (totalPaid >= totalFee && totalFee > 0 ? 'paid' : totalPaid > 0 ? 'partial' : 'unpaid'),
          isFullyPaid: totalPaid >= totalFee && totalFee > 0
        },
        paymentsCount: payments.length,
        payments: payments.map(p => ({
          date: p.date,
          amount: fmtMoney(p.amountCents, cur),
          method: p.method || 'Direct',
          reference: p.reference || p.note || '-'
        })),
        invoicesCount: invoices.length,
        invoices: invoices.map(i => ({
          number: i.number,
          status: i.status,
          amountDue: fmtMoney(i.amountDueCents, cur),
          dueDate: i.dueDate
        })),
        navigationUrl: `#leads/${encodeURIComponent(lead.company)}`
      };
    }

    case 'getPendingInvoices': {
      const q = { voided: false };
      const rawStatus = args.status ? String(args.status).toLowerCase().trim() : '';

      if (rawStatus === 'all') {
        // No status filter
      } else if (rawStatus === 'paid') {
        q.status = 'paid';
      } else if (rawStatus === 'void') {
        q.voided = true;
      } else if (rawStatus === 'partial') {
        q.status = 'partial';
      } else if (rawStatus === 'requested') {
        q.status = 'requested';
      } else if (rawStatus === 'open' || rawStatus === 'pending' || !rawStatus) {
        q.status = mongoose.trusted({ $in: ['requested', 'partial'] });
      } else {
        q.status = rawStatus;
      }

      if (args.leadId && /^[a-f\d]{24}$/i.test(args.leadId)) {
        q.lead = args.leadId;
      } else if (args.company) {
        const leadRes = await resolveLead(args.company);
        if (leadRes.resolved && leadRes.lead) {
          q.lead = leadRes.lead._id;
        } else {
          const re = new RegExp(String(args.company).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
          q['clientSnapshot.company'] = re;
        }
      }

      const invoices = await Invoice.find(q)
        .sort('-createdAt')
        .limit(20)
        .populate('lead', 'company contact phone currency')
        .lean();

      return {
        count: invoices.length,
        invoices: invoices.map(inv => ({
          id: String(inv._id),
          number: inv.number,
          company: inv.lead?.company || inv.clientSnapshot?.company || 'Unknown',
          currency: inv.currency,
          amountDue: fmtMoney(inv.amountDueCents, inv.currency),
          amountDueCents: inv.amountDueCents,
          paidCents: inv.paidCents || 0,
          totalFee: fmtMoney(inv.totalFeeCents || 0, inv.currency),
          dueDate: inv.dueDate,
          status: inv.status,
          method: inv.requestedMethod
        }))
      };
    }

    case 'getInvoiceDetails': {
      let invoice;
      if (args.invoiceId && /^[a-f\d]{24}$/i.test(args.invoiceId)) {
        invoice = await Invoice.findById(args.invoiceId).populate('lead').populate('approvedBy', 'name');
      } else if (args.number) {
        invoice = await Invoice.findOne({ number: String(args.number).trim() }).populate('lead').populate('approvedBy', 'name');
      }

      if (!invoice) return { found: false, error: 'Invoice not found.' };

      const payments = await Payment.find({ invoice: invoice._id, voided: false }).sort('-date').lean();

      return {
        found: true,
        invoice: {
          id: String(invoice._id),
          number: invoice.number,
          company: invoice.lead?.company || invoice.clientSnapshot?.company || 'Unknown',
          leadId: invoice.lead ? String(invoice.lead._id) : null,
          currency: invoice.currency,
          totalFee: fmtMoney(invoice.totalFeeCents || 0, invoice.currency),
          amountDue: fmtMoney(invoice.amountDueCents, invoice.currency),
          amountDueCents: invoice.amountDueCents,
          paidCents: invoice.paidCents || 0,
          paid: fmtMoney(invoice.paidCents || 0, invoice.currency),
          dueDate: invoice.dueDate,
          status: invoice.status,
          requestedMethod: invoice.requestedMethod,
          voided: invoice.voided,
          payments: payments.map(p => ({
            id: String(p._id),
            amount: fmtMoney(p.amountCents, invoice.currency),
            date: p.date,
            method: p.method,
            reference: p.reference
          }))
        }
      };
    }

    case 'draftCreateInvoice': {
      const leadQuery = args.leadId || args.company;
      if (!leadQuery) return { error: 'Lead ID or company name is required to draft an invoice.' };

      const leadRes = await resolveLead(leadQuery);
      if (!leadRes.resolved) return leadRes;
      const lead = leadRes.lead;

      if (lead.status !== 'passed') {
        return { error: `Only passed leads can receive invoices. "${lead.company}" is currently "${lead.status}".` };
      }

      let amountCents = args.amountDueCents;
      if (amountCents === undefined && args.amountDue !== undefined) {
        amountCents = Math.round(Number(args.amountDue) * 100);
      }
      if (!amountCents || amountCents <= 0) {
        return { error: 'A positive invoice amount is required.' };
      }

      const remaining = Math.max(0, (lead.feeCents || 0) - (lead.paidCents || 0));
      if (amountCents > remaining) {
        return {
          error: `Requested amount (${fmtMoney(amountCents, lead.currency)}) exceeds remaining balance (${fmtMoney(remaining, lead.currency)}). Total agreed fee is ${fmtMoney(lead.feeCents || 0, lead.currency)}, with ${fmtMoney(lead.paidCents || 0, lead.currency)} already paid.`
        };
      }

      // Single open invoice rule
      const openExists = await Invoice.exists({
        lead: lead._id,
        voided: false,
        status: mongoose.trusted({ $in: ['requested', 'partial'] })
      });
      if (openExists) {
        return {
          error: `An open invoice already exists for "${lead.company}". Please settle or void it before creating a new installment invoice.`
        };
      }

      const dueDate = args.dueDate || new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
      const requestedMethod = args.requestedMethod || 'Bank transfer';
      const notes = args.notes || `Installment invoice for ${lead.company}`;

      const actionId = `act_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      const summary = `Create invoice of ${fmtMoney(amountCents, lead.currency)} for ${lead.company} (Due: ${dueDate})`;

      const payload = {
        leadId: String(lead._id),
        company: lead.company,
        amountDueCents: amountCents,
        dueDate,
        requestedMethod,
        notes
      };

      const pendingAction = await CopilotPendingAction.create({
        actionId,
        user: user.id,
        actionType: 'create_invoice',
        summary,
        payload,
        expiresAt
      });

      return {
        actionRequired: 'confirmation',
        pendingAction: {
          actionId: pendingAction.actionId,
          type: 'create_invoice',
          summary: pendingAction.summary,
          details: {
            company: lead.company,
            amountDue: fmtMoney(amountCents, lead.currency),
            dueDate,
            requestedMethod,
            remainingAfter: fmtMoney(Math.max(0, remaining - amountCents), lead.currency)
          },
          expiresInSeconds: 600
        }
      };
    }

    case 'draftRecordPayment': {
      const leadQuery = args.leadId || args.company;
      if (!leadQuery) return { error: 'Lead ID or company name is required to record a payment.' };

      const leadRes = await resolveLead(leadQuery);
      if (!leadRes.resolved) return leadRes;
      const lead = leadRes.lead;

      if (lead.status !== 'passed') {
        return { error: `Only passed leads can record payments. "${lead.company}" is currently "${lead.status}".` };
      }

      let amountCents = args.amountCents;
      if (amountCents === undefined && args.amount !== undefined) {
        amountCents = Math.round(Number(args.amount) * 100);
      }
      if (!amountCents || amountCents <= 0) {
        return { error: 'A positive payment amount is required.' };
      }

      const paymentDate = args.date || new Date().toISOString().slice(0, 10);
      const todayIso = new Date().toISOString().slice(0, 10);
      if (paymentDate > todayIso) {
        return { error: 'Payment date cannot be in the future.' };
      }

      // Overpayment check
      const totalFee = lead.feeCents || 0;
      const currentPaid = lead.paidCents || 0;
      if (currentPaid + amountCents > totalFee && !args.confirmOver) {
        return {
          error: `This payment of ${fmtMoney(amountCents, lead.currency)} exceeds the agreed fee of ${fmtMoney(totalFee, lead.currency)}. Already paid: ${fmtMoney(currentPaid, lead.currency)}. Set confirmOver: true to proceed.`,
          code: 'OVERPAY'
        };
      }

      // Auto-link open invoice if available
      let invoiceId = args.invoiceId;
      if (!invoiceId) {
        const openInvoices = await Invoice.find({
          lead: lead._id,
          voided: false,
          status: mongoose.trusted({ $in: ['requested', 'partial'] })
        });
        if (openInvoices.length === 1) {
          invoiceId = String(openInvoices[0]._id);
        }
      }

      const actionId = `act_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      const method = args.method || 'Bank transfer';
      const summary = `Record payment of ${fmtMoney(amountCents, lead.currency)} for ${lead.company} via ${method}`;

      const payload = {
        leadId: String(lead._id),
        company: lead.company,
        amountCents,
        date: paymentDate,
        method,
        reference: args.reference || '',
        note: args.note || 'Recorded via AI Copilot',
        invoiceId: invoiceId || undefined,
        confirmOver: Boolean(args.confirmOver)
      };

      const pendingAction = await CopilotPendingAction.create({
        actionId,
        user: user.id,
        actionType: 'record_payment',
        summary,
        payload,
        expiresAt
      });

      return {
        actionRequired: 'confirmation',
        pendingAction: {
          actionId: pendingAction.actionId,
          type: 'record_payment',
          summary: pendingAction.summary,
          details: {
            company: lead.company,
            amount: fmtMoney(amountCents, lead.currency),
            date: paymentDate,
            method,
            linkedInvoice: invoiceId ? 'Yes' : 'None',
            newBalance: fmtMoney(Math.max(0, totalFee - (currentPaid + amountCents)), lead.currency)
          },
          expiresInSeconds: 600
        }
      };
    }

    case 'getAgentList': {
      const agents = await User.find({ role: 'agent', isActive: true })
        .select('name username monthlyTarget')
        .sort('name')
        .lean();

      return {
        count: agents.length,
        agents: agents.map(a => ({
          id: String(a._id),
          name: a.name,
          username: `@${a.username}`,
          monthlyTarget: a.monthlyTarget || 0
        }))
      };
    }

    case 'getAgentAttendance': {
      const query = args.agent || args.agentId || args.username;
      if (!query) return { error: 'Agent name, username, or ID is required.' };
      const agentRes = await resolveAgent(query);
      if (!agentRes.resolved) return agentRes;
      const agent = agentRes.agent;

      const date = args.date || getDhakaToday();
      const record = await Attendance.findOne({ agent: agent._id, date }).populate('markedBy', 'name');

      return {
        found: Boolean(record),
        agent: {
          id: String(agent._id),
          name: agent.name,
          username: `@${agent.username}`
        },
        date,
        status: record ? record.status : 'Not Marked',
        statusLabel: record ? attendanceStatusLabel(record.status) : 'Not Marked',
        markedBy: record?.markedBy?.name || null,
        updatedAt: record?.updatedAt || null
      };
    }

    case 'getAgentAttendanceHistory': {
      const query = args.agent || args.agentId || args.username;
      if (!query) return { error: 'Agent name, username, or ID is required.' };
      const agentRes = await resolveAgent(query);
      if (!agentRes.resolved) return agentRes;
      const agent = agentRes.agent;

      const days = Math.min(Math.max(1, Number(args.days) || 14), 60);
      const toDate = args.toDate || getDhakaToday();
      const d = new Date(toDate + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - (days - 1));
      const fromDate = d.toISOString().slice(0, 10);

      const records = await Attendance.find({
        agent: agent._id,
        date: mongoose.trusted({ $gte: fromDate, $lte: toDate })
      }).sort('-date').lean();

      const summary = {
        present: records.filter(r => r.status === 'P').length,
        late: records.filter(r => r.status === 'L').length,
        absent: records.filter(r => r.status === 'A').length,
        totalMarked: records.length
      };

      return {
        agent: {
          id: String(agent._id),
          name: agent.name,
          username: `@${agent.username}`
        },
        range: { fromDate, toDate, days },
        summary,
        records: records.map(r => ({
          date: r.date,
          status: r.status,
          statusLabel: attendanceStatusLabel(r.status)
        }))
      };
    }

    case 'draftMarkAttendance': {
      const query = args.agent || args.agentId || args.username;
      if (!query) return { error: 'Agent name, username, or ID is required.' };
      const agentRes = await resolveAgent(query);
      if (!agentRes.resolved) return agentRes;
      const agent = agentRes.agent;

      const statusCode = normalizeAttendanceStatus(args.status);
      if (!statusCode) {
        return {
          error: `Invalid or ambiguous status "${args.status}". Valid statuses are Present (P), Late (L), or Absent (A).`,
          allowedStatuses: ['Present', 'Late', 'Absent']
        };
      }

      const date = args.date || getDhakaToday();
      const todayDhaka = getDhakaToday();
      if (date > todayDhaka) {
        return { error: 'Cannot mark attendance for a future date.' };
      }

      const existing = await Attendance.findOne({ agent: agent._id, date });
      const statusText = attendanceStatusLabel(statusCode);

      const actionId = `act_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      const summary = existing
        ? `Update ${agent.name} (@${agent.username}) attendance from ${attendanceStatusLabel(existing.status)} to ${statusText} for ${date}`
        : `Mark ${agent.name} (@${agent.username}) as ${statusText} for ${date}`;

      const payload = {
        agentId: String(agent._id),
        agentName: agent.name,
        agentUsername: agent.username,
        date,
        status: statusCode
      };

      const pendingAction = await CopilotPendingAction.create({
        actionId,
        user: user.id,
        actionType: 'mark_attendance',
        summary,
        payload,
        expiresAt
      });

      return {
        actionRequired: 'confirmation',
        pendingAction: {
          actionId: pendingAction.actionId,
          type: 'mark_attendance',
          summary: pendingAction.summary,
          details: {
            agent: `${agent.name} (@${agent.username})`,
            date,
            status: statusText,
            previouslyMarked: existing ? attendanceStatusLabel(existing.status) : 'Not marked'
          },
          expiresInSeconds: 600
        }
      };
    }

    case 'getDailyCallSummary': {
      const date = args.date || getDhakaToday();
      const calls = await CallLog.find({
        createdAt: mongoose.trusted({
          $gte: new Date(date + 'T00:00:00.000Z'),
          $lte: new Date(date + 'T23:59:59.999Z')
        })
      }).populate('agent', 'name').lean();

      const outcomes = { connected: 0, no_answer: 0, follow_up: 0, not_interested: 0 };
      for (const c of calls) {
        if (outcomes[c.outcome] !== undefined) outcomes[c.outcome]++;
      }

      return {
        date,
        totalCalls: calls.length,
        outcomes
      };
    }

    case 'getRecentAuditLogs': {
      const limit = Math.min(Math.max(1, Number(args.limit) || 10), 50);
      const logs = await AuditLog.find().sort('-createdAt').limit(limit).populate('actor', 'name username').lean();
      return {
        count: logs.length,
        logs: logs.map(l => ({
          id: String(l._id),
          action: l.action,
          user: l.actor?.name || 'System',
          target: l.target,
          meta: l.meta,
          createdAt: l.createdAt
        }))
      };
    }

    case 'getDashboardSummary': {
      const [stats, moneyStats] = await Promise.all([
        Lead.aggregate([
          { $match: { deleted: false } },
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              passed: { $sum: { $cond: [{ $eq: ['$status', 'passed'] }, 1, 0] } },
              pending: { $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] } },
              failed: { $sum: { $cond: [{ $eq: ['$status', 'failed'] }, 1, 0] } },
              follow_up: { $sum: { $cond: [{ $eq: ['$status', 'follow_up'] }, 1, 0] } }
            }
          }
        ]),
        Lead.aggregate([
          { $match: { deleted: false, status: 'passed' } },
          {
            $group: {
              _id: '$currency',
              billed: { $sum: '$feeCents' },
              collected: { $sum: '$paidCents' }
            }
          }
        ])
      ]);

      const s = stats[0] || { total: 0, passed: 0, pending: 0, failed: 0, follow_up: 0 };
      const financialByCurrency = moneyStats.map(m => {
        const cur = m._id || 'CAD';
        return {
          currency: cur,
          billed: fmtMoney(m.billed, cur),
          collected: fmtMoney(m.collected, cur),
          outstanding: fmtMoney(Math.max(0, m.billed - m.collected), cur)
        };
      });

      return {
        leadsSummary: {
          totalLeads: s.total,
          passedLeads: s.passed,
          pendingReview: s.pending,
          failedLeads: s.failed,
          followUpRequired: s.follow_up,
          passRate: s.total > 0 ? Math.round((s.passed / s.total) * 100) + '%' : '0%'
        },
        financials: financialByCurrency
      };
    }

    case 'getFollowUpLeads': {
      const date = args.date || new Date().toISOString().slice(0, 10);
      const leads = await Lead.find({
        deleted: false,
        status: 'follow_up',
        followUpDate: date
      })
        .populate('agent', 'name')
        .select('company contact phone email followUpDate followUpReason agent currency feeCents')
        .lean();

      return {
        date,
        count: leads.length,
        leads: leads.map(l => ({
          id: String(l._id),
          company: l.company,
          contact: l.contact,
          phone: l.phone,
          followUpReason: l.followUpReason || 'No reason specified',
          agent: l.agent?.name || 'Unassigned'
        }))
      };
    }

    case 'draftLead': {
      const company = String(args.company || '').trim();
      const contact = String(args.contact || '').trim();
      const phone = String(args.phone || '').trim();
      const address = String(args.address || '').trim() || 'Address Pending';
      const meetingDate = args.meetingDate || new Date().toISOString().slice(0, 10);
      const meetingTime = args.meetingTime || '14:00';
      const currency = args.currency || 'CAD';
      const feeCents = Number(args.feeCents) > 0 ? Number(args.feeCents) : 500000;

      if (!company || !contact) {
        return {
          error: 'Both company name and contact person are required to create a lead draft.',
          missingFields: [!company ? 'company' : '', !contact ? 'contact' : ''].filter(Boolean)
        };
      }

      // Check duplicates
      const dups = await Lead.find({
        deleted: false,
        $or: [
          { company: new RegExp(`^${company.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') },
          ...(phone ? [{ phone }] : [])
        ]
      }).limit(2).select('company contact status');

      const actionId = `act_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes TTL

      const payload = {
        company,
        contact,
        phone: phone || '+14165550199',
        jobTitle: args.jobTitle || 'Business Owner',
        email: args.email || '',
        address,
        country: args.country || 'Canada',
        currency,
        feeCents,
        meetingDate,
        meetingTime,
        notes: args.notes || 'Lead drafted via LeadFlow AI Copilot'
      };

      const pendingAction = await CopilotPendingAction.create({
        actionId,
        user: user.id,
        actionType: 'create_lead',
        summary: `Create new lead for "${company}" (Contact: ${contact}, Budget: ${fmtMoney(feeCents, currency)})`,
        payload,
        expiresAt
      });

      return {
        actionRequired: 'confirmation',
        pendingAction: {
          actionId: pendingAction.actionId,
          type: 'create_lead',
          summary: pendingAction.summary,
          details: {
            company: payload.company,
            contact: payload.contact,
            phone: payload.phone,
            fee: fmtMoney(payload.feeCents, payload.currency),
            meetingDate: payload.meetingDate,
            meetingTime: payload.meetingTime
          },
          possibleDuplicates: dups.map(d => ({ company: d.company, contact: d.contact, status: d.status })),
          expiresInSeconds: 600
        }
      };
    }

    case 'draftUpdateLeadStatus': {
      if (!args.leadId || !/^[a-f\d]{24}$/i.test(args.leadId)) {
        return { error: 'Valid 24-character Lead ID is required to update status.' };
      }

      const lead = await Lead.findOne({ _id: args.leadId, deleted: false }).select('+feeCents +paidCents');
      if (!lead) return { error: 'Lead not found in CRM.' };

      const actionId = `act_${crypto.randomBytes(12).toString('hex')}`;
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

      const payload = {
        leadId: String(lead._id),
        oldStatus: lead.status,
        newStatus: args.status,
        followUpDate: args.followUpDate || undefined,
        reason: args.reason || `Status updated via Copilot to ${args.status}`
      };

      const pendingAction = await CopilotPendingAction.create({
        actionId,
        user: user.id,
        actionType: 'update_lead_status',
        summary: `Update "${lead.company}" status from ${lead.status.toUpperCase()} to ${args.status.toUpperCase()}`,
        payload,
        expiresAt
      });

      return {
        actionRequired: 'confirmation',
        pendingAction: {
          actionId: pendingAction.actionId,
          type: 'update_lead_status',
          summary: pendingAction.summary,
          details: {
            company: lead.company,
            fromStatus: lead.status,
            toStatus: args.status,
            reason: payload.reason,
            followUpDate: payload.followUpDate
          },
          expiresInSeconds: 600
        }
      };
    }

    case 'navigateDashboard': {
      const target = ALLOWED_NAV_ROUTES.includes(args.targetRoute) ? args.targetRoute : '';
      let hash = target;
      if (args.searchQuery && target === 'leads') {
        hash = `leads/${encodeURIComponent(args.searchQuery)}`;
      }
      return {
        action: 'navigate',
        route: target,
        hash,
        label: target ? target.charAt(0).toUpperCase() + target.slice(1) : 'Main Dashboard'
      };
    }

    default:
      return { error: `Tool "${name}" is not implemented.` };
  }
}
