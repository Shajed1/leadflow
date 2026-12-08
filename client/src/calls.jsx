import { useState } from "react";
import { api } from "./api";
import { useA, useGet, Modal, KC, Load, $$, ago, Badge } from "./ui.jsx";

/* ---------- Daily calls: agent types how many calls he finished, can edit later ---------- */
export function DailyCalls({ id, adm, reload }) {
  const { toast } = useA(),
    [d, , rl] = useGet("/calls/daily/" + id),
    [date, setDate] = useState(ago(0)),
    [n, setN] = useState("");
  const m = {};
  d?.days.forEach((x) => (m[x.date] = x.count));
  const days = [...Array(14)].map((_, i) => ago(i)),
    total = days.reduce((t, x) => t + (m[x] || 0), 0);
  const pick = (dt) => {
    setDate(dt);
    setN(m[dt] != null ? String(m[dt]) : "");
  };
  const save = async () => {
    const count = parseInt(n, 10);
    if (!(count >= 0)) return toast("Enter the number of calls (0 or more)");
    try {
      await api("/calls/daily", { method: "PUT", body: { date, count } });
      toast(`Saved: ${count} calls on ${date}`);
      rl();
      reload && reload();
    } catch (x) {
      toast(x.message);
    }
  };
  return (
    <>
      <h3>Calls completed</h3>
      {!adm && (
        <>
          <div className="f" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
            <div>
              <label>Day</label>
              <input
                type="date"
                value={date}
                min={ago(14)}
                max={ago(0)}
                onChange={(x) => pick(x.target.value)}
              />
            </div>
            <div>
              <label>Number of calls</label>
              <input
                type="number"
                min="0"
                value={n}
                placeholder={m[date] != null ? String(m[date]) : "e.g. 85"}
                onChange={(x) => setN(x.target.value)}
                onKeyDown={(x) => x.key === "Enter" && save()}
              />
            </div>
            <button className="btn" onClick={save}>
              {m[date] != null ? "Update" : "Save"}
            </button>
          </div>
          <small style={{ color: "#A3AED0" }}>
            Type the total calls you completed that day. You can change a day
            again any time within the last 14 days.
          </small>
        </>
      )}
      <div className="tw" style={{ marginTop: 12 }}>
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Calls</th>
              {!adm && <th />}
            </tr>
          </thead>
          <tbody>
            {days.map((dt) => (
              <tr key={dt}>
                <td>{dt === ago(0) ? dt + " (today)" : dt}</td>
                <td>
                  <b>{m[dt] != null ? m[dt] : "-"}</b>
                </td>
                {!adm && (
                  <td>
                    <a
                      href="#"
                      onClick={(ev) => {
                        ev.preventDefault();
                        pick(dt);
                      }}
                    >
                      Edit
                    </a>
                  </td>
                )}
              </tr>
            ))}
            <tr>
              <td>
                <b>Last 14 days</b>
              </td>
              <td>
                <b>{total}</b>
              </td>
              {!adm && <td />}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------- Call sheets ---------- */
const SheetLink = ({ s }) =>
  s.link ? (
    <a href={s.link} target="_blank" rel="noopener noreferrer">
      Open sheet
    </a>
  ) : (
    <span style={{ color: "#A3AED0" }}>No link</span>
  );

// Compact card shown on the agent profile (agent sees own sheets, admin sees that agent's)
export function AgentSheets({ id, adm }) {
  const [d, e] = useGet(adm ? "/sheets?agent=" + id : "/sheets");
  if (!d) return <Load d={d} e={e} />;
  return (
    <div className="card" style={{ marginBottom: 18 }}>
      <h3>{adm ? "Assigned call sheets" : "My call sheet"}</h3>
      {!d.sheets.length && (
        <p style={{ color: "#A3AED0" }}>
          {adm ? "No sheet assigned to this agent yet." : "No sheet assigned yet. Your admin will assign one."}
          {adm && (
            <>
              {" "}
              <a href="#sheets">Assign one</a>
            </>
          )}
        </p>
      )}
      <div className="g g2">
        {d.sheets.map((s) => (
          <div key={s._id} className="card" style={{ background: "var(--bg)" }}>
            <b style={{ fontSize: 16 }}>{s.name}</b>{" "}
            {!s.active && <Badge t="Paused" c="#FFB547" />}
            <p style={{ margin: "8px 0" }}>
              {s.serials ? (
                <>
                  Work on serial no. <b>{s.serials}</b>
                </>
              ) : (
                "Whole sheet"
              )}
            </p>
            {s.note && <p style={{ color: "#A3AED0", margin: "0 0 8px" }}>{s.note}</p>}
            <SheetLink s={s} />
          </div>
        ))}
      </div>
    </div>
  );
}

function SheetForm({ sheet, agents, onDone, onClose }) {
  const { toast } = useA(),
    [f, setF] = useState({
      agentId: sheet?.agent?._id || sheet?.agent?.id || agents[0]?.id || "",
      name: sheet?.name || "",
      link: sheet?.link || "",
      serials: sheet?.serials || "",
      note: sheet?.note || "",
    }),
    [err, setErr] = useState(""),
    set = (k) => (x) => setF({ ...f, [k]: x.target.value });
  const go = async () => {
    setErr("");
    try {
      if (sheet) {
        await api("/sheets/" + sheet._id, {
          method: "PATCH",
          body: { ...f },
        });
        toast("Sheet updated");
      } else {
        const b = {};
        Object.keys(f).forEach((k) => f[k] !== "" && (b[k] = f[k]));
        await api("/sheets", { method: "POST", body: b });
        toast("Sheet assigned");
      }
      onDone();
    } catch (x) {
      setErr(x.message);
    }
  };
  return (
    <>
      <div className="fg">
        <div>
          <label>Agent</label>
          <select value={f.agentId} onChange={set("agentId")}>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label>Sheet name</label>
          <input
            value={f.name}
            onChange={set("name")}
            placeholder="e.g. NZ Plumbers - Auckland"
          />
        </div>
        <div className="w">
          <label>Sheet link (Google Sheet or any link, optional)</label>
          <input
            value={f.link}
            onChange={set("link")}
            placeholder="https://docs.google.com/spreadsheets/..."
          />
        </div>
        <div>
          <label>Serial numbers to call</label>
          <input
            value={f.serials}
            onChange={set("serials")}
            placeholder="1-50, 200-350"
          />
        </div>
        <div>
          <label>Note (optional)</label>
          <input value={f.note} onChange={set("note")} />
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      <br />
      <button className="btn" onClick={go} disabled={!f.agentId || !f.name.trim()}>
        {sheet ? "Save changes" : "Assign sheet"}
      </button>{" "}
      {onClose && (
        <button className="btn o" onClick={onClose}>
          Cancel
        </button>
      )}
    </>
  );
}

export function Sheets() {
  const { user } = useA();
  const adm = Boolean(user && (user.role === "admin" || user.role === "superadmin" || user.isSuperAdmin));
  return adm ? <AdminSheets /> : <AgentSheetsPage />;
}
function AgentSheetsPage() {
  const [d, e] = useGet("/sheets");
  return (
    <>
      <Load d={d} e={e} />
      {d && !d.sheets.length && (
        <div className="card">
          <p style={{ color: "#A3AED0" }}>No sheet assigned yet. Your admin will assign one.</p>
        </div>
      )}
      <div className="g g2">
        {d?.sheets.map((s) => (
          <div key={s._id} className="card">
            <h3>{s.name}</h3>
            <p>
              {s.serials ? (
                <>
                  Work on serial no. <b>{s.serials}</b>
                </>
              ) : (
                "Whole sheet"
              )}
            </p>
            {s.note && <p style={{ color: "#A3AED0" }}>{s.note}</p>}
            <SheetLink s={s} />
          </div>
        ))}
      </div>
    </>
  );
}
function AdminSheets() {
  const { toast } = useA(),
    [fa, setFa] = useState(""),
    [d, e, rl] = useGet("/sheets" + (fa ? "?agent=" + fa : "")),
    [us] = useGet("/users"),
    [ed, setEd] = useState();
  const agents = (us?.users || []).filter((u) => u.role === "agent" && u.isActive);
  const act = (fn) => async () => {
    try {
      await fn();
      rl();
    } catch (x) {
      toast(x.message);
    }
  };
  return (
    <>
      <div className="card" style={{ marginBottom: 18 }}>
        <h3>Assign a call sheet</h3>
        <p style={{ color: "#A3AED0", marginTop: 0 }}>
          Only the sheet name, link and serial range are saved here. The sheet
          itself stays in Google Sheets.
        </p>
        {agents.length ? (
          <SheetForm key={agents.length + (d?.sheets.length || 0)} agents={agents} onDone={rl} />
        ) : (
          <p style={{ color: "#A3AED0" }}>Create an agent first.</p>
        )}
      </div>
      <div className="card">
        <div className="f" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <h3 style={{ margin: 0 }}>Assigned sheets</h3>
          <select value={fa} onChange={(x) => setFa(x.target.value)}>
            <option value="">All agents</option>
            {agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <Load d={d} e={e} />
        <div className="tw">
          <table>
            <thead>
              <tr>
                <th>Agent</th>
                <th>Sheet</th>
                <th>Serial no.</th>
                <th>Link</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d?.sheets.map((s) => (
                <tr key={s._id}>
                  <td>
                    <a href={"#agent/" + (s.agent?._id || s.agent?.id)}>{s.agent?.name}</a>
                  </td>
                  <td>
                    <b>{s.name}</b>
                    {s.note && (
                      <div style={{ color: "#A3AED0", fontSize: 12 }}>{s.note}</div>
                    )}
                  </td>
                  <td>{s.serials || "All"}</td>
                  <td>
                    <SheetLink s={s} />
                  </td>
                  <td>
                    <Badge t={s.active ? "Active" : "Paused"} c={s.active ? "#05CD99" : "#FFB547"} />
                  </td>
                  <td style={{ whiteSpace: "nowrap" }}>
                    <a
                      href="#"
                      onClick={(ev) => {
                        ev.preventDefault();
                        setEd(s);
                      }}
                    >
                      Edit
                    </a>{" "}
                    |{" "}
                    <a
                      href="#"
                      onClick={(ev) => {
                        ev.preventDefault();
                        act(() =>
                          api("/sheets/" + s._id, {
                            method: "PATCH",
                            body: { active: !s.active },
                          }),
                        )();
                      }}
                    >
                      {s.active ? "Pause" : "Resume"}
                    </a>{" "}
                    |{" "}
                    <a
                      href="#"
                      onClick={(ev) => {
                        ev.preventDefault();
                        confirm(`Delete sheet "${s.name}"?`) &&
                          act(() => api("/sheets/" + s._id, { method: "DELETE" }))();
                      }}
                    >
                      Delete
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d && !d.sheets.length && <p style={{ color: "#A3AED0" }}>No sheets yet.</p>}
        </div>
      </div>
      {ed && (
        <Modal onClose={() => setEd()}>
          <h3>Edit sheet</h3>
          <SheetForm
            sheet={ed}
            agents={agents}
            onClose={() => setEd()}
            onDone={() => {
              setEd();
              rl();
            }}
          />
        </Modal>
      )}
    </>
  );
}

/* ---------- Reports: daily / weekly / monthly, and any previous day ---------- */
export function Reports() {
  const [p, setP] = useState("day"),
    [dt, setDt] = useState(ago(0)),
    [d, e] = useGet(`/analytics/report?period=${p}&date=${dt}`);
  const shift = (n) => {
    const x = new Date(dt + "T00:00:00Z");
    if (p === "day") x.setUTCDate(x.getUTCDate() + n);
    else if (p === "week") x.setUTCDate(x.getUTCDate() + 7 * n);
    else {
      x.setUTCDate(1);
      x.setUTCMonth(x.getUTCMonth() + n);
    }
    const s = x.toISOString().slice(0, 10);
    setDt(s > ago(0) ? ago(0) : s);
  };
  const label = !d ? "" : d.from === d.to ? d.from : `${d.from} to ${d.to}`,
    isNow = d && d.to >= ago(0);
  return (
    <>
      <div className="tabs">
        {[
          ["day", "Daily"],
          ["week", "Weekly"],
          ["month", "Monthly"],
        ].map((t) => (
          <button key={t[0]} className={"tab" + (p === t[0] ? " on" : "")} onClick={() => setP(t[0])}>
            {t[1]}
          </button>
        ))}
      </div>
      <div className="f" style={{ margin: "14px 0", flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn o" onClick={() => shift(-1)}>
          Previous {p}
        </button>
        <input
          type="date"
          value={dt}
          max={ago(0)}
          onChange={(x) => x.target.value && setDt(x.target.value > ago(0) ? ago(0) : x.target.value)}
        />
        <button className="btn o" disabled={dt >= ago(0)} onClick={() => shift(1)}>
          Next {p}
        </button>
        {dt !== ago(0) && (
          <button className="btn" onClick={() => setDt(ago(0))}>
            Today
          </button>
        )}
        {d && (
          <b style={{ marginLeft: 8 }}>
            Showing {label}
            {isNow ? " (so far)" : ""}
          </b>
        )}
      </div>
      <Load d={d} e={e} />
      {d && (
        <>
          <div className="g k">
            <KC i="chart" l="Leads" v={d.totals.total} />
            <KC i="ck" l="Passed" v={d.totals.passed} />
            <KC i="x" l="Failed" v={d.totals.failed} />
            <KC i="fu" l="Follow-up" v={d.totals.follow_up} />
            <KC i="ph" l="Calls" v={d.calls} />
            {d.payments.map((x) => (
              <KC key={x._id} i="ck" l={`Collected (${x._id})`} v={$$(x.total, x._id)} />
            ))}
          </div>
          <div className="card">
            <h3>By agent</h3>
            <div className="tw">
              <table>
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Calls</th>
                    <th>Leads</th>
                    <th>Passed</th>
                    <th>Failed</th>
                    <th>Follow-up</th>
                    <th>Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {d.rows.map((r) => (
                    <tr key={r.name}>
                      <td>
                        <b>{r.name}</b>
                      </td>
                      <td>{r.calls}</td>
                      <td>{r.total}</td>
                      <td>{r.passed}</td>
                      <td>{r.failed}</td>
                      <td>{r.follow_up}</td>
                      <td>{r.pending}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </>
  );
}
