import { useState } from 'react';
import { api, downloadBlob } from './api';
import { useA, useGet, Load, $$, Badge, Modal } from './ui';
import { KC } from './ui';

const INVOICE_STATUS = {
  requested: ['Requested', '#4318FF'],
  partial: ['Partially Paid', '#FFB547'],
  paid: ['Paid', '#05CD99'],
  void: ['Void', '#EE5D50']
};

export const InvBadge = ({ s }) => {
  const [lab, col] = INVOICE_STATUS[s] || [s, '#A3AED0'];
  return <Badge t={lab} c={col} />;
};

export function InvoicesPage() {
  const { user, toast, ask } = useA();
  const [tab, setTab] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [downloading, setDownloading] = useState(null);

  const queryPath = `/invoices?page=${page}&limit=25${tab ? `&status=${tab}` : ''}${
    q ? `&q=${encodeURIComponent(q)}` : ''
  }`;
  const [d, e, rl] = useGet(queryPath);

  if (!d) return <Load d={d} e={e} />;

  const invs = d.invoices || [];
  const totalDue = invs
    .filter(i => !i.voided)
    .reduce((a, b) => a + (b.amountDueCents || 0), 0);
  const totalPaid = invs
    .filter(i => !i.voided)
    .reduce((a, b) => a + (b.paidCents || 0), 0);
  const outstanding = Math.max(0, totalDue - totalPaid);

  const onDownload = async inv => {
    try {
      setDownloading(inv._id);
      await downloadBlob(`/invoices/${inv._id}/pdf`, `Invoice-${inv.number}.pdf`);
      toast('Invoice downloaded');
    } catch (err) {
      toast(err.message);
    } finally {
      setDownloading(null);
    }
  };

  const onVoid = async inv => {
    const reason = prompt(`Reason for voiding ${inv.number}?`);
    if (!reason) return;
    try {
      const confirmPassword = await ask();
      if (!confirmPassword) return;
      await api(`/invoices/${inv._id}/void`, {
        method: 'POST',
        body: { reason, confirmPassword }
      });
      toast(`Invoice ${inv.number} voided`);
      rl();
    } catch (err) {
      toast(err.message);
    }
  };

  const copyMessage = inv => {
    const contact = inv.clientSnapshot?.contact || 'there';
    const num = inv.number;
    const due = $$(inv.amountDueCents, inv.currency);
    const alreadyPaid = inv.alreadyPaidCents || 0;
    const remCents = inv.status === 'paid'
      ? Math.max(0, (inv.totalFeeCents || 0) - (inv.paidCents || 0))
      : Math.max(0, (inv.totalFeeCents || 0) - alreadyPaid - (inv.amountDueCents || 0));
    const rem = $$(remCents, inv.currency);
    const msg = `Hi ${contact}, please find invoice ${num}. Amount due now: ${due}. Remaining after payment: ${rem}.`;
    navigator.clipboard?.writeText(msg);
    toast('Client message copied to clipboard');
  };

  return (
    <>
      <div className="g k">
        <KC i="chart" l="Total Invoiced" v={$$(totalDue, 'CAD')} />
        <KC i="ck" l="Total Collected" v={$$(totalPaid, 'CAD')} />
        <KC i="fu" l="Outstanding" v={$$(outstanding, 'CAD')} />
        <KC i="list" l="Invoices Count" v={String(d.total ?? invs.length)} />
      </div>

      <div className="card">
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
            marginBottom: 16
          }}
        >
          <h3 style={{ margin: 0 }}>All Invoices</h3>
          <div className="f" style={{ margin: 0, minWidth: 260 }}>
            <input
              placeholder="Search invoice #, client, company..."
              value={q}
              onChange={e => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <div className="tabs">
          {[
            ['', 'All'],
            ['requested', 'Requested'],
            ['partial', 'Partially Paid'],
            ['paid', 'Paid'],
            ['void', 'Void']
          ].map(t => (
            <button
              key={t[0]}
              className={'tab' + (tab === t[0] ? ' on' : '')}
              onClick={() => {
                setTab(t[0]);
                setPage(1);
              }}
            >
              {t[1]}
            </button>
          ))}
        </div>

        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Invoice #</th>
                <th>Client</th>
                <th>Due Date</th>
                <th>Amount Due</th>
                <th>Paid</th>
                <th>Method</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {invs.map(inv => (
                <tr key={inv._id}>
                  <td>
                    <b style={{ color: 'var(--p)' }}>{inv.number}</b>
                    {inv.type === 'final' && (
                      <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--g)', fontWeight: 700 }}>
                        FINAL
                      </span>
                    )}
                  </td>
                  <td>
                    <b>{inv.clientSnapshot?.company || inv.lead?.company || 'Client'}</b>
                    <div className="sub">{inv.clientSnapshot?.contact}</div>
                  </td>
                  <td>{inv.dueDate}</td>
                  <td>
                    <b>{$$(inv.amountDueCents, inv.currency)}</b>
                  </td>
                  <td>{$$(inv.paidCents, inv.currency)}</td>
                  <td>{inv.requestedMethod || '-'}</td>
                  <td>
                    <InvBadge s={inv.status} />
                  </td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                    <button
                      className="btn o"
                      style={{ padding: '6px 12px', fontSize: 12, marginRight: 6 }}
                      disabled={downloading === inv._id}
                      onClick={() => onDownload(inv)}
                    >
                      {downloading === inv._id ? 'Downloading...' : 'PDF'}
                    </button>
                    <button
                      className="btn o"
                      style={{ padding: '6px 10px', fontSize: 12, marginRight: 6 }}
                      title="Copy WhatsApp/Email text"
                      onClick={() => copyMessage(inv)}
                    >
                      Copy msg
                    </button>
                    {!inv.voided && (
                      <button
                        className="btn R"
                        style={{ padding: '6px 10px', fontSize: 12 }}
                        onClick={() => onVoid(inv)}
                      >
                        Void
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!invs.length && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', color: '#A3AED0', padding: 24 }}>
                    No invoices found
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {d.total > 25 && (
          <div className="f" style={{ justifyContent: 'flex-end', marginTop: 16 }}>
            <button
              className="btn o"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
            >
              Prev
            </button>
            <span style={{ alignSelf: 'center', color: '#A3AED0' }}>Page {page}</span>
            <button
              className="btn o"
              disabled={page * 25 >= d.total}
              onClick={() => setPage(p => p + 1)}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </>
  );
}

// Request Invoice Modal component (used in LeadModal and InvoicesPage)
export function RequestInvoiceModal({ lead, onClose, onDone }) {
  const { toast } = useA();
  const cur = lead.currency || 'CAD';
  const remaining = Math.max(0, (lead.feeCents || 0) - (lead.paidCents || 0));
  const [f, setF] = useState({
    amt: remaining ? String(remaining / 100) : '',
    dueDate: new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10),
    method: 'Bank transfer',
    notes: `Installment for ${lead.company}`
  });
  const [submitting, setSubmitting] = useState(false);

  const onSubmit = async () => {
    const amtCents = Math.round(parseFloat(f.amt) * 100);
    if (!amtCents || amtCents <= 0) {
      toast('Enter a valid amount');
      return;
    }
    if (amtCents > remaining) {
      toast(`Amount due cannot exceed remaining balance of ${$$(remaining, cur)}`);
      return;
    }
    if (!f.dueDate) {
      toast('Select a due date');
      return;
    }
    try {
      setSubmitting(true);
      const res = await api('/invoices', {
        method: 'POST',
        body: {
          leadId: lead._id || lead.id,
          amountDueCents: amtCents,
          dueDate: f.dueDate,
          requestedMethod: f.method,
          notes: f.notes
        }
      });
      toast(`Invoice ${res.invoice.number} created`);
      onDone(res.invoice);
      onClose();
    } catch (err) {
      toast(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginTop: 0 }}>Request Invoice</h3>
      <p style={{ color: '#A3AED0', fontSize: 13 }}>
        Create an invoice for <b>{lead.company}</b>. Total fee: {$$(lead.feeCents, cur)}, Already paid:{' '}
        {$$(lead.paidCents || 0, cur)}, Remaining: <b>{$$(remaining, cur)}</b>.
      </p>

      <div className="fg">
        <div>
          <label>Amount due now ({cur})</label>
          <input
            type="number"
            step="0.01"
            value={f.amt}
            onChange={e => setF({ ...f, amt: e.target.value })}
            placeholder="e.g. 200"
          />
        </div>
        <div>
          <label>Due date</label>
          <input
            type="date"
            value={f.dueDate}
            onChange={e => setF({ ...f, dueDate: e.target.value })}
          />
        </div>
        <div className="w">
          <label>Preferred Payment Method</label>
          <select value={f.method} onChange={e => setF({ ...f, method: e.target.value })}>
            <option value="Bank transfer">Bank transfer</option>
            <option value="Apple Pay">Apple Pay</option>
            <option value="Payoneer">Payoneer</option>
            <option value="PayPal">PayPal</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div className="w">
          <label>Invoice note / description</label>
          <input
            value={f.notes}
            onChange={e => setF({ ...f, notes: e.target.value })}
            placeholder="e.g. Initial 40% deposit for Web Development"
          />
        </div>
      </div>

      <div className="f" style={{ marginTop: 16 }}>
        <button className="btn" disabled={submitting} onClick={onSubmit}>
          {submitting ? 'Creating...' : 'Issue Invoice'}
        </button>
        <button className="btn o" onClick={onClose}>
          Cancel
        </button>
      </div>
    </Modal>
  );
}
