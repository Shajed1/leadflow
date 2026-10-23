import { useState } from "react";
import { api, downloadBlob } from "./api";
import { useA, useGet, Modal, KC, Load, Badge, $$ } from "./ui.jsx";

const ST = {
  ok: ["On track", "#05CD99"],
  due: ["Call due", "#FFB547"],
  ended: ["Window ended", "#A3AED0"],
  closed: ["Closed", "#4318FF"],
};
const KIND = { call: "Call", sms: "SMS", whatsapp: "WhatsApp", email: "Email", note: "Note" };
const OUT = { "": "-", reached: "Reached", no_answer: "No answer", voicemail: "Voicemail", sent: "Sent" };

// Ready-made follow-up messages. Placeholders: {name} {company} {project} {admin} {agency}
const TPL = [
  { day: 3, title: "Day 3 - Thank you / delivery check",
    text: "Hi {name}, this is {admin} from {agency}. Thank you for choosing us for {project}. Everything has been delivered - is it all working well on your side? If anything needs a tweak, just reply here and we will take care of it." },
  { day: 14, title: "Day 14 - Check-in",
    text: "Hi {name}, {admin} from {agency} here. It has been two weeks since {project} went live for {company}. How is it going? Any questions, issues or small changes you would like? Happy to help." },
  { day: 30, title: "Day 30 - Support and next steps",
    text: "Hi {name}, {admin} from {agency}. A month in - we wanted to make sure {project} is giving {company} the results you expected. If you want to add anything or need support, tell us and we will sort it out." },
  { day: 45, title: "Day 45 - Final check and review request",
    text: "Hi {name}, {admin} from {agency}. This is our final follow-up for {project}. We are glad to have worked with {company}. If you are happy with the work, a short review or a referral would mean a lot to us. Thank you!" },
];
const fill = (t, o) => t.replace(/\{(\w+)\}/g, (_, k) => o[k] ?? "");
const dstr = (d) => (d ? new Date(d).toLocaleString() : "-");

export function MarkDelivered({ lead, onDone }) {
  const { toast } = useA(),
    [o, setO] = useState(false),
    [f, setF] = useState({
      deliveredAt: new Date().toISOString().slice(0, 10),
      projectName: "", invoiceNo: "", contractUrl: "", invoiceUrl: "", summary: "",
    }),
    set = (k) => (x) => setF({ ...f, [k]: x.target.value });
  const go = async () => {
    if (lead.payStatus !== "paid" && !confirm("This client is not fully paid yet. Mark as delivered anyway?")) return;
    try {
      await api("/delivered", { method: "POST", body: { leadId: lead._id, ...f } });
      toast("Moved to Completed Projects");
      setO(false);
      onDone();
    } catch (x) {
      toast(x.message);
    }
  };
  return (
    <>
      <button className="btn o" style={{ marginTop: 10, marginLeft: 8 }} onClick={() => setO(true)}>
        Mark project delivered
      </button>
      {o && (
        <Modal onClose={() => setO(false)}>
          <h3>Project delivered - {lead.company}</h3>
          <p style={{ color: "#A3AED0" }}>
            The client moves to Completed Projects and a follow-up window starts (45 days by default).
          </p>
          <div className="fg">
            <div><label>Delivery date</label><input type="date" value={f.deliveredAt} onChange={set("deliveredAt")} /></div>
            <div><label>Invoice number</label><input value={f.invoiceNo} onChange={set("invoiceNo")} /></div>
            <div className="w"><label>Project name</label><input value={f.projectName} onChange={set("projectName")} placeholder="e.g. Business website" /></div>
            <div className="w"><label>Contract link (Google Drive / Dropbox)</label><input value={f.contractUrl} onChange={set("contractUrl")} placeholder="https://..." /></div>
            <div className="w"><label>Invoice link</label><input value={f.invoiceUrl} onChange={set("invoiceUrl")} placeholder="https://..." /></div>
            <div className="w"><label>What was delivered / notes</label><textarea rows={3} value={f.summary} onChange={set("summary")} /></div>
          </div>
          <br />
          <button className="btn G" onClick={go}>Confirm delivered</button>{" "}
          <button className="btn o" onClick={() => setO(false)}>Cancel</button>
        </Modal>
      )}
    </>
  );
}

function Detail({ del, onClose, onChange }) {
  const { toast, user } = useA(),
    [st] = useGet("/settings"),
    l = del.lead,
    [e, setE] = useState({
      projectName: del.projectName || "", summary: del.summary || "", invoiceNo: del.invoiceNo || "",
      contractUrl: del.contractUrl || "", invoiceUrl: del.invoiceUrl || "", followUpDays: String(del.followUpDays),
    }),
    [c, setC] = useState({ kind: "call", outcome: "reached", note: "" }),
    set = (k) => (x) => setE({ ...e, [k]: x.target.value }),
    setCx = (k) => (x) => setC({ ...c, [k]: x.target.value }),
    digits = (l.phone || "").replace(/\D/g, ""),
    vars = {
      name: (l.contact || "").split(" ")[0], company: l.company,
      project: del.projectName || "your project", admin: user.name,
      agency: st?.settings?.agencyName || "our team",
    };
  const run = async (fn, msg) => {
    try { await fn(); if (msg) toast(msg); onChange(); } catch (x) { toast(x.message); }
  };
  const save = () => run(() => api("/delivered/" + del._id, { method: "PATCH", body: { ...e, followUpDays: parseInt(e.followUpDays) || 45 } }), "Saved");
  const log = (body) => run(() => api(`/delivered/${del._id}/contact`, { method: "POST", body }), "Logged");
  const [lab, col] = ST[del.state];
  return (
    <Modal onClose={onClose}>
      <h3 style={{ marginBottom: 4 }}>{l.company}</h3>
      <div className="f" style={{ marginBottom: 6 }}>
        <Badge t={lab} c={col} />
        <span style={{ color: "#A3AED0" }}>Day {Math.max(0, del.dayNum)} of {del.followUpDays} - {del.daysLeft >= 0 ? del.daysLeft + " days left" : "window ended"}</span>
      </div>
      <p style={{ margin: "0 0 10px" }}>
        <b>{l.contact}</b> <span style={{ color: "#A3AED0" }}>{l.jobTitle}</span><br />
        {l.phone} {l.email && <span style={{ color: "#A3AED0" }}>- {l.email}</span>}<br />
        <span style={{ color: "#A3AED0" }}>Agent: {l.agent?.name} - Paid {$$(l.paidCents, l.currency)} of {$$(l.feeCents, l.currency)}</span>
      </p>
      <div className="f">
        <a className="btn" href={"tel:" + l.phone}>Call</a>
        <a className="btn G" target="_blank" rel="noreferrer" href={"https://wa.me/" + digits}>WhatsApp</a>
        {l.email && <a className="btn o" href={"mailto:" + l.email}>Email</a>}
      </div>

      <h4 style={{ margin: "14px 0 6px" }}>Project file</h4>
      <div className="fg">
        <div><label>Project name</label><input value={e.projectName} onChange={set("projectName")} /></div>
        <div><label>Invoice number</label><input value={e.invoiceNo} onChange={set("invoiceNo")} /></div>
        <div className="w"><label>Contract link</label><input value={e.contractUrl} onChange={set("contractUrl")} placeholder="https://..." /></div>
        <div className="w"><label>Invoice link</label><input value={e.invoiceUrl} onChange={set("invoiceUrl")} placeholder="https://..." /></div>
        <div className="w"><label>Notes</label><textarea rows={2} value={e.summary} onChange={set("summary")} /></div>
        <div><label>Follow-up days</label><input type="number" value={e.followUpDays} onChange={set("followUpDays")} /></div>
      </div>
      <div className="f" style={{ marginTop: 10 }}>
        <button className="btn" onClick={save}>Save</button>
        {del.contractUrl && <a className="btn o" target="_blank" rel="noreferrer" href={del.contractUrl}>Open contract</a>}
        {del.invoiceUrl && <a className="btn o" target="_blank" rel="noreferrer" href={del.invoiceUrl}>Open invoice</a>}
        {l.paidCents >= l.feeCents && l.feeCents > 0 && (
          <button
            className="btn G"
            onClick={async () => {
              try {
                const res = await api("/invoices/final", {
                  method: "POST",
                  body: { leadId: l._id || l.id },
                });
                await downloadBlob(`/invoices/${res.invoice._id}/pdf`, `Final-Invoice-${res.invoice.number}.pdf`);
                toast("Final Paid Invoice downloaded");
              } catch (err) {
                toast(err.message);
              }
            }}
          >
            Final Paid Invoice (PDF)
          </button>
        )}
      </div>

      <h4 style={{ margin: "14px 0 6px" }}>Log a follow-up</h4>
      <div className="f">
        <select value={c.kind} onChange={setCx("kind")}>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <select value={c.outcome} onChange={setCx("outcome")}>{Object.entries(OUT).map(([k, v]) => <option key={k} value={k}>{k ? v : "No outcome"}</option>)}</select>
      </div>
      <input placeholder="What did the client say?" value={c.note} onChange={setCx("note")} />
      <button className="btn G" style={{ marginTop: 10 }} onClick={async () => { await log(c); setC({ ...c, note: "" }); }}>Save to timeline</button>
      <div className="tl">
        {[...del.contacts].reverse().map((x, i) => (
          <div key={i}>{dstr(x.at)} - {x.by}: <b>{KIND[x.kind]}</b> {x.outcome ? "(" + OUT[x.outcome] + ")" : ""} {x.note}</div>
        ))}
        {!del.contacts.length && <div>No follow-up logged yet</div>}
      </div>

      <h4 style={{ margin: "14px 0 6px" }}>Ready messages (copy or open in WhatsApp / SMS)</h4>
      {TPL.map((t) => {
        const m = fill(t.text, vars);
        return (
          <div key={t.day} style={{ background: "var(--bg)", borderRadius: 12, padding: 12, marginBottom: 8 }}>
            <b>{t.title}</b>
            <p style={{ margin: "6px 0", fontSize: 13 }}>{m}</p>
            <div className="f" style={{ marginBottom: 0 }}>
              <button className="btn o" onClick={() => { navigator.clipboard?.writeText(m); toast("Copied"); }}>Copy</button>
              <a className="btn G" target="_blank" rel="noreferrer" href={`https://wa.me/${digits}?text=${encodeURIComponent(m)}`} onClick={() => log({ kind: "whatsapp", outcome: "sent", note: t.title })}>WhatsApp</a>
              <a className="btn" href={`sms:${l.phone}?&body=${encodeURIComponent(m)}`} onClick={() => log({ kind: "sms", outcome: "sent", note: t.title })}>SMS</a>
            </div>
          </div>
        );
      })}

      <div className="f" style={{ marginTop: 12 }}>
        <button className="btn o" onClick={() => run(() => api("/delivered/" + del._id, { method: "PATCH", body: { closed: !del.closed } }), del.closed ? "Re-opened" : "Closed")}>
          {del.closed ? "Re-open follow-up" : "Close follow-up"}
        </button>
        <button className="btn o" onClick={onClose}>Done</button>
      </div>
    </Modal>
  );
}

export function Delivered() {
  const [d, er, rl] = useGet("/delivered"),
    [tab, setTab] = useState("active"),
    [sel, setSel] = useState(),
    [q, setQ] = useState("");
  if (!d) return <Load d={d} e={er} />;
  const L = d.deliveries,
    act = L.filter((x) => ["ok", "due"].includes(x.state)),
    TABS = [
      ["active", "Active", (x) => ["ok", "due"].includes(x.state)],
      ["due", "Call due", (x) => x.state === "due"],
      ["ended", "Window ended", (x) => x.state === "ended"],
      ["closed", "Closed", (x) => x.state === "closed"],
      ["all", "All", () => true],
    ],
    fn = TABS.find((t) => t[0] === tab)[2],
    rows = L.filter(fn).filter((x) => !q || (x.lead.company + x.lead.contact + x.lead.phone + (x.projectName || "")).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="g k">
        <KC i="ck" l="Delivered projects" v={L.length} />
        <KC i="users" l="In follow-up window" v={act.length} />
        <KC i="ph" l="Calls due now" v={act.filter((x) => x.state === "due").length} />
        <KC i="fu" l="Ending in 7 days" v={act.filter((x) => x.daysLeft <= 7).length} />
      </div>
      <div className="card">
        <h3>Completed Projects</h3>
        <div className="tabs">
          {TABS.map((t) => (
            <button key={t[0]} className={"tab" + (tab === t[0] ? " on" : "")} onClick={() => setTab(t[0])}>
              {t[1]} ({L.filter(t[2]).length})
            </button>
          ))}
        </div>
        <div className="f"><input placeholder="Search company, contact, phone, project..." value={q} onChange={(x) => setQ(x.target.value)} /></div>
        <div className="tw">
          <table>
            <thead><tr><th>Client</th><th>Contact</th><th>Phone</th><th>Delivered</th><th>Follow-up window</th><th>Last contact</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x._id} className="cl" onClick={() => setSel(x._id)}>
                  <td><b>{x.lead.company}</b><br /><small style={{ color: "#A3AED0" }}>{x.projectName}</small></td>
                  <td>{x.lead.contact}</td>
                  <td>{x.lead.phone}</td>
                  <td>{x.deliveredAt}</td>
                  <td style={{ minWidth: 140 }}>
                    <div className="pb"><i style={{ width: Math.min(100, Math.max(0, (x.dayNum / x.followUpDays) * 100)) + "%" }} /></div>
                    <small style={{ color: "#A3AED0" }}>Day {Math.max(0, x.dayNum)} / {x.followUpDays}</small>
                  </td>
                  <td>{x.lastContactAt ? new Date(x.lastContactAt).toLocaleDateString() : "Never"}</td>
                  <td><Badge t={ST[x.state][0]} c={ST[x.state][1]} /></td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={7} style={{ color: "#A3AED0" }}>Nothing here yet</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      {sel && L.find((x) => x._id === sel) && <Detail del={L.find((x) => x._id === sel)} onClose={() => setSel()} onChange={rl} />}
    </>
  );
}
