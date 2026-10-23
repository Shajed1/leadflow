import crypto from 'crypto';
import mongoose from 'mongoose';
import { Lead, Payment, Invoice, CopilotPendingAction, Settings, AuditLog } from '../models.js';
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
    description: 'List open, requested, or unpaid invoices with amounts due and due dates.',
    parameters: {
      type: 'object',
      properties: {
        leadId: { type: 'string', description: 'Optional lead ID filter' },
        status: { type: 'string', enum: ['requested', 'partial', 'paid', 'void'], description: 'Invoice status filter' }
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
    name: 'navigateDashboard',
    description: 'Guide or navigate the Super Admin dashboard to an authorized page or record.',
    parameters: {
      type: 'object',
      properties: {
        targetRoute: {
          type: 'string',
          enum: ALLOWED_NAV_ROUTES,
          description: 'Dashboard route to navigate to (e.g. "leads", "pay", "invoices", "settings", "delivered")'
        },
        searchQuery: { type: 'string', description: 'Optional search filter to apply on the target page' }
      },
      required: ['targetRoute']
    }
  }
];

// Server-side Tool Execution Handlers
export async function executeTool(name, args, { user }) {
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
      let lead;
      if (args.leadId && /^[a-f\d]{24}$/i.test(args.leadId)) {
        lead = await Lead.findOne({ _id: args.leadId, deleted: false })
          .select('+feeCents +paidCents +payStatus +adminNotes')
          .populate('agent', 'name')
          .populate('reviewedBy', 'name');
      } else if (args.company) {
        const re = new RegExp(String(args.company).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        lead = await Lead.findOne({ company: re, deleted: false })
          .select('+feeCents +paidCents +payStatus +adminNotes')
          .populate('agent', 'name')
          .populate('reviewedBy', 'name');
      }

      if (!lead) {
        return { found: false, error: 'Lead not found in CRM.' };
      }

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
          agent: lead.agent?.name || 'Unassigned',
          notes: lead.notes || '',
          followUpDate: lead.followUpDate || null,
          followUpReason: lead.followUpReason || null
        }
      };
    }

    case 'getPaymentSummary': {
      let lead;
      if (args.leadId && /^[a-f\d]{24}$/i.test(args.leadId)) {
        lead = await Lead.findOne({ _id: args.leadId, deleted: false }).select('+feeCents +paidCents +payStatus');
      } else if (args.company) {
        const re = new RegExp(String(args.company).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
        lead = await Lead.findOne({ company: re, deleted: false }).select('+feeCents +paidCents +payStatus');
      }

      if (!lead) {
        return { found: false, error: `No client or lead matching "${args.company || args.leadId}" found.` };
      }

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
      if (args.status) {
        q.status = args.status;
      } else {
        q.status = { $in: ['requested', 'partial'] };
      }
      if (args.leadId && /^[a-f\d]{24}$/i.test(args.leadId)) {
        q.lead = args.leadId;
      }

      const invoices = await Invoice.find(q)
        .sort('-createdAt')
        .limit(15)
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
          dueDate: inv.dueDate,
          status: inv.status,
          method: inv.requestedMethod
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
