import { useState, useEffect } from "react";
import { api, downloadBlob } from "./api";
import { Icon, Area, Stack, Donut, SC, LB } from "./charts";
import { Sheets, AgentSheets, Reports } from "./calls.jsx";
import { Delivered, MarkDelivered } from "./delivered.jsx";
import { InvoicesPage, RequestInvoiceModal, InvBadge } from "./invoices.jsx";
import { AICopilot } from "./copilot.jsx";
import {
  Ctx,
  useA,
  PC,
  $$,
  ago,
  ini,
  Badge,
  SB,
  PB,
  KC,
  Modal,
  Creds,
  useGet,
  Load,
} from "./ui.jsx";
import {
  PwModal,
  Force2FA,
  Security,
  SettingsPage,
  ProfileExtras,
  Bell,
  ExportBtn,
  BulkBar,
} from "./extra.jsx";
const useHash = () => {
  const [h, setH] = useState(location.hash.slice(1));
  useEffect(() => {
    const f = () => setH(location.hash.slice(1));
    addEventListener("hashchange", f);
    return () => removeEventListener("hashchange", f);
  }, []);
  return h;
};
export default function App() {
  const [user, setUser] = useState(),
    [ready, setReady] = useState(false),
    [tm, setTm] = useState("");
  const [pw, setPw] = useState(),
    ask = () => new Promise((r) => setPw({ r })),
    toast = (m) => {
      setTm(m);
      setTimeout(() => setTm(""), 2500);
    },
    logout = async () => {
      await api("/auth/logout", { method: "POST" }).catch(() => {});
      setUser(null);
      location.hash = "";
    };
  useEffect(() => {
    api("/auth/me")
      .then((r) => setUser(r.user))
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (!user) return;
    let t;
    const R = () => {
        clearTimeout(t);
        t = setTimeout(logout, 30 * 60e3);
      },
      ev = ["click", "keydown", "mousemove"];
    ev.forEach((e) => addEventListener(e, R));
    R();
    return () => {
      clearTimeout(t);
      ev.forEach((e) => removeEventListener(e, R));
    };
  }, [user]);
  if (!ready) return null;
  return (
    <Ctx.Provider value={{ user, setUser, toast, logout, ask }}>
      {!user ? (
        <Login />
      ) : user.mustChangePassword ? (
        <ForcePw />
      ) : user.needs2fa ? (
        <Force2FA />
      ) : (
        <Shell />
      )}
      {pw && (
        <PwModal
          onDone={(v) => {
            pw.r(v);
            setPw();
          }}
        />
      )}
      <div id="toast" style={{ display: tm ? "block" : "none" }}>
        {tm}
      </div>
    </Ctx.Provider>
  );
}
function Login() {
  const { setUser } = useA(),
    [f, setF] = useState({ username: "", password: "", code: "" }),
    [e, setE] = useState(""),
    [n, setN] = useState(false);
  const go = async (ev) => {
    ev.preventDefault();
    setE("");
    try {
      setUser(
        (
          await api("/auth/login", {
            method: "POST",
            body: { ...f, code: f.code || undefined },
          })
        ).user,
      );
    } catch (x) {
      x.data?.code === "2FA_REQUIRED" && setN(true);
      setE(x.message);
    }
  };
  return (
    <div className="lw">
      <form className="lb" onSubmit={go}>
        <div className="logo" style={{ border: 0, padding: "0 0 4px" }}>
          Lead<b>Flow</b>
        </div>
        <p style={{ color: "#A3AED0", margin: "0 0 20px" }}>
          Sign in to your agency workspace
        </p>
        <label>Username</label>
        <input
          autoComplete="username"
          value={f.username}
          onChange={(x) => setF({ ...f, username: x.target.value })}
        />
        <br />
        <br />
        <label>Password</label>
        <input
          type="password"
          autoComplete="current-password"
          value={f.password}
          onChange={(x) => setF({ ...f, password: x.target.value })}
        />
        {n && (
          <>
            <br />
            <br />
            <label>2FA code (or backup code)</label>
            <input
              autoFocus
              value={f.code}
              onChange={(x) => setF({ ...f, code: x.target.value })}
            />
          </>
        )}
        <p className="err">{e}</p>
        <button className="btn" style={{ width: "100%" }}>
          Sign in
        </button>
      </form>
    </div>
  );
}
function ForcePw() {
  const { setUser, logout } = useA(),
    [f, setF] = useState({ currentPassword: "", newPassword: "" }),
    [e, setE] = useState("");
  const go = async (ev) => {
    ev.preventDefault();
    setE("");
    try {
      setUser(
        (await api("/auth/change-password", { method: "POST", body: f })).user,
      );
    } catch (x) {
      setE(x.message);
    }
  };
  return (
    <div className="lw">
      <form className="lb" onSubmit={go}>
        <h3 style={{ marginTop: 0 }}>Set a new password</h3>
        <p style={{ color: "#A3AED0" }}>
          Use 12+ characters with upper case, lower case and a digit.
        </p>
        <label>Current (temporary) password</label>
        <input
          type="password"
          value={f.currentPassword}
          onChange={(x) => setF({ ...f, currentPassword: x.target.value })}
        />
        <br />
        <br />
        <label>New password</label>
        <input
          type="password"
          autoComplete="new-password"
          value={f.newPassword}
          onChange={(x) => setF({ ...f, newPassword: x.target.value })}
        />
        <p className="err">{e}</p>
        <button className="btn" style={{ width: "100%" }}>
          Save password
        </button>
        <br />
        <br />
        <a
          href="#"
          onClick={(ev) => {
            ev.preventDefault();
            logout();
          }}
        >
          Sign out
        </a>
      </form>
    </div>
  );
}
function Shell() {
  const { user, logout } = useA(),
    h = useHash(),
    adm = user.role === "admin" || user.role === "superadmin" || Boolean(user.isSuperAdmin),
    [open, setOpen] = useState(false),
    [route, rid] = h.split("/");
  const nav = adm
    ? [
        ["", "home", "Main Dashboard"],
        ["leads", "list", "All Leads"],
        ["invoices", "list", "Invoices"],
        ["agents", "users", "Agents"],
        ["sheets", "list", "Call Sheets"],
        ["new", "plus", "Add Lead"],
        ["pay", "chart", "Payments"],
        ["delivered", "ck", "Completed Projects"],
        ["reports", "list", "Reports"],
        ["audit", "shield", "Audit Log"],
        ["settings", "shield", "Settings"],
        ["security", "shield", "Security"],
      ]
    : [
        ["", "user", "My Profile"],
        ["leads", "list", "My Leads"],
        ["sheets", "list", "My Sheets"],
        ["new", "plus", "Submit Lead"],
        ["security", "shield", "Security"],
      ];
  const theme = () => {
    const r = document.documentElement,
      d =
        r.dataset.theme === "dark" ||
        (!r.dataset.theme && matchMedia("(prefers-color-scheme:dark)").matches);
    r.dataset.theme = d ? "light" : "dark";
    localStorage.setItem("theme", r.dataset.theme);
  };
  const known = nav.some((n) => n[0] === route) || (adm && route === "agent"),
    R = known ? route : "",
    title = R === "agent" ? "Agent Profile" : nav.find((n) => n[0] === R)[2];
  const page =
    R === "leads" ? (
      <Leads key={rid} q0={decodeURIComponent(rid || "")} />
    ) : R === "invoices" ? (
      <InvoicesPage />
    ) : R === "reports" ? (
      <Reports />
    ) : R === "sheets" ? (
      <Sheets />
    ) : R === "settings" ? (
      <SettingsPage />
    ) : R === "security" ? (
      <Security />
    ) : R === "new" ? (
      <LeadForm />
    ) : R === "agents" ? (
      <Agents />
    ) : R === "agent" ? (
      <Profile id={rid} key={rid} />
    ) : R === "delivered" ? (
      <Delivered />
    ) : R === "pay" ? (
      <Payments />
    ) : R === "audit" ? (
      <Audit />
    ) : adm ? (
      <Dashboard />
    ) : (
      <Profile id={user.id} key={user.id} />
    );
  return (
    <div className="app">
      <aside className={"side" + (open ? " o" : "")}>
        <div className="logo">
          Lead<b>Flow</b>
        </div>
        {nav.map((n) => (
          <button
            key={n[0]}
            className={
              "nv" +
              (n[0] === R || (R === "agent" && n[0] === "agents") ? " on" : "")
            }
            onClick={() => {
              location.hash = n[0];
              setOpen(false);
            }}
          >
            <Icon n={n[1]} />
            {n[2]}
          </button>
        ))}
        <button className="nv" onClick={logout}>
          <Icon n="out" />
          Sign out
        </button>
        <div className="promo">
          <b>{adm ? "Admin Control" : "Daily Target"}</b>
          {adm
            ? "Review leads, keep unfinished ones in follow-up."
            : "Submit quality leads every day."}
        </div>
      </aside>
      <div className="main">
        <div className="top">
          <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <button className="ib hb" onClick={() => setOpen(!open)}>
              <Icon n="menu" z={26} />
            </button>
            <div>
              <small>Pages / {title}</small>
              <h1>{title}</h1>
            </div>
          </div>
          <div className="pill">
            <input
              placeholder="Search leads..."
              style={{ width: 150, padding: "6px 10px" }}
              onKeyDown={(e) =>
                e.key === "Enter" &&
                (location.hash = "leads/" + encodeURIComponent(e.target.value))
              }
            />
            <Bell />
            <button className="ib" onClick={theme}>
              <Icon n="mn" />
            </button>
            <span>{user.name}</span>
            <div className="av">{ini(user.name)}</div>
          </div>
        </div>
        {page}
      </div>
      {user?.isSuperAdmin && <AICopilot />}
    </div>
  );
}
const G = (a, k) => a.map((r) => ({ label: k(r), v: r }));
function Dashboard() {
  const [d, e] = useGet("/analytics/admin");
  if (!d) return <Load d={d} e={e} />;
  const s = d.stats;
  return (
    <>
      <div className="g k">
        <KC i="chart" l="Total Leads" v={s.total} />
        <KC i="ck" l="Passed" v={s.passed} />
        <KC i="list" l="Pending Review" v={s.pending} />
        <KC i="chart" l="Pass Rate" v={s.passRate + "%"} />
      </div>
      <div className="g k">
        <KC i="x" l="Failed" v={s.failed} />
        <KC i="fu" l="Follow-up" v={s.follow_up} />
        <KC i="users" l="Today's Meetings" v={d.todaysMeetings} />
        <KC
          i="ph"
          l="Calls Today"
          v={d.callsToday}
          x={<small>{d.activeAgents} active agents</small>}
        />
      </div>
      <div className="card" style={{ marginBottom: 18 }}>
        <h3>Money</h3>
        {!d.money.length && (
          <p style={{ color: "#A3AED0" }}>No passed leads yet.</p>
        )}
        {d.money.length > 0 && (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Currency</th>
                  <th>Billed</th>
                  <th>Collected</th>
                  <th>Due</th>
                  <th style={{ minWidth: 140 }}>Paid</th>
                </tr>
              </thead>
              <tbody>
                {d.money.map((m) => {
                  const pct = m.billed
                    ? Math.round((m.collected / m.billed) * 100)
                    : 0;
                  return (
                    <tr key={m._id}>
                      <td>
                        <b>{m._id}</b>
                      </td>
                      <td>{$$(m.billed, m._id)}</td>
                      <td>{$$(m.collected, m._id)}</td>
                      <td>{$$(Math.max(0, m.billed - m.collected), m._id)}</td>
                      <td>
                        <div className="pb">
                          <i style={{ width: pct + "%" }} />
                        </div>
                        <small>{pct}%</small>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="g g2">
        <div className="card">
          <h3>Leads - last 14 days</h3>
          <Area rows={d.series} />
        </div>
        <div className="card">
          <h3>Lead Status</h3>
          <Donut
            total={s.total}
            items={Object.keys(LB).map((k) => [LB[k], s[k], SC[k]])}
          />
        </div>
      </div>
      <div className="g g2">
        <div className="card">
          <h3>Agents</h3>
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Leads</th>
                  <th>Passed</th>
                  <th>Calls today</th>
                  <th>Calls (month)</th>
                  <th>Attend.</th>
                </tr>
              </thead>
              <tbody>
                {d.byAgent.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <a href={"#agent/" + a.id}>{a.name}</a>
                    </td>
                    <td>{a.total}</td>
                    <td>
                      {a.passed} ({a.passRate}%)
                    </td>
                    <td>{a.callsToday}</td>
                    <td>{a.calls}</td>
                    <td>{a.attendancePct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>Upcoming Follow-ups</h3>
          {!d.upcomingFollowUps.length && (
            <p style={{ color: "#A3AED0" }}>Nothing due.</p>
          )}
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Company</th>
                  <th>Agent</th>
                  <th>Due</th>
                </tr>
              </thead>
              <tbody>
                {d.upcomingFollowUps.map((l) => (
                  <tr key={l._id}>
                    <td>
                      <b>{l.company}</b>
                    </td>
                    <td>{l.agent?.name}</td>
                    <td>{l.followUpDate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </>
  );
}
function Leads({ q0 = "" }) {
  const { user } = useA(),
    adm = user.role === "admin",
    [tab, setTab] = useState(""),
    [qi, setQi] = useState(q0),
    [q, setQ] = useState(q0),
    [ck, setCk] = useState([]),
    [ag, setAg] = useState(""),
    [pay, setPay] = useState(""),
    [pg, setPg] = useState(1),
    [sel, setSel] = useState();
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qi);
      setPg(1);
    }, 400);
    return () => clearTimeout(t);
  }, [qi]);
  const qs = new URLSearchParams({
    page: pg,
    limit: 25,
    ...(tab && { status: tab }),
    ...(q && { q }),
    ...(adm && ag && { agent: ag }),
    ...(adm && pay && { pay }),
  }).toString();
  const [d, e, reload] = useGet("/leads?" + qs),
    [an] = useGet(adm ? "/analytics/admin" : "/analytics/agent/" + user.id),
    [us] = useGet(adm ? "/users" : null),
    s = an?.stats;
  return (
    <>
      {an && (
        <div className="g g2">
          <div className="card">
            <h3>Lead Trend</h3>
            <Area rows={an.series} />
          </div>
          <div className="card">
            <h3>{adm ? "Leads by Agent" : "Weekly Leads"}</h3>
            <Stack
              groups={
                adm
                  ? G(an.byAgent, (a) => a.name.split(" ")[0])
                  : G(an.weekly, (r) => r.date.slice(8))
              }
            />
          </div>
        </div>
      )}
      <div className="card">
        <div className="tabs">
          {[
            ["", "All", s?.total],
            ["pending", "Pending", s?.pending],
            ["passed", "Passed", s?.passed],
            ["failed", "Failed", s?.failed],
            ["follow_up", "Follow-up", s?.follow_up],
          ].map((t) => (
            <button
              key={t[0]}
              className={"tab" + (tab === t[0] ? " on" : "")}
              onClick={() => {
                setTab(t[0]);
                setPg(1);
              }}
            >
              {t[1]} ({t[2] ?? "-"})
            </button>
          ))}
        </div>
        <div className="f">
          <input
            placeholder="Search company, contact, phone..."
            value={qi}
            onChange={(x) => setQi(x.target.value)}
          />
          {adm && (
            <>
              <select
                value={ag}
                onChange={(x) => {
                  setAg(x.target.value);
                  setPg(1);
                }}
              >
                <option value="">All agents</option>
                {us?.users
                  .filter((u) => u.role === "agent")
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name}
                    </option>
                  ))}
              </select>
              <select
                value={pay}
                onChange={(x) => {
                  setPay(x.target.value);
                  setPg(1);
                }}
              >
                <option value="">All payments</option>
                <option value="paid">Fully paid</option>
                <option value="partial">Partially paid</option>
                <option value="unpaid">Unpaid</option>
              </select>
              <ExportBtn />
            </>
          )}
        </div>
        {adm && ck.length > 0 && (
          <BulkBar
            ids={ck}
            onDone={() => {
              setCk([]);
              reload();
            }}
          />
        )}
        <Load d={d} e={e} />
        {d && (
          <div className="tw">
            <table>
              <thead>
                <tr>
                  {adm && <th />}
                  <th>Company</th>
                  <th>Contact</th>
                  <th>Phone</th>
                  {adm && <th>Agent</th>}
                  <th>Meeting</th>
                  <th>Status</th>
                  {adm && <th>Payment</th>}
                </tr>
              </thead>
              <tbody>
                {d.leads.map((l) => (
                  <tr key={l._id} className="cl" onClick={() => setSel(l._id)}>
                    {adm && (
                      <td onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          style={{ width: 16 }}
                          checked={ck.includes(l._id)}
                          onChange={(e) =>
                            setCk(
                              e.target.checked
                                ? [...ck, l._id]
                                : ck.filter((x) => x !== l._id),
                            )
                          }
                        />
                      </td>
                    )}
                    <td>
                      <b>{l.company}</b>
                    </td>
                    <td>
                      {l.contact}
                      <div className="sub">{l.jobTitle}</div>
                    </td>
                    <td>{l.phone}</td>
                    {adm && <td>{l.agent?.name}</td>}
                    <td>
                      {l.meetingDate}
                      <div className="sub">
                        {l.meetingTime} {l.timeZone}
                      </div>
                    </td>
                    <td>
                      <SB s={l.status} />
                    </td>
                    {adm && (
                      <td>
                        <PB s={l.status === "passed" ? l.payStatus : null} />
                      </td>
                    )}
                  </tr>
                ))}
                {!d.leads.length && (
                  <tr>
                    <td
                      colSpan="7"
                      style={{
                        textAlign: "center",
                        padding: 30,
                        color: "#A3AED0",
                      }}
                    >
                      No leads found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {d && (
          <div
            className="f"
            style={{ marginTop: 12, justifyContent: "space-between" }}
          >
            <span className="sub">{d.total} leads</span>
            <span>
              <button
                className="btn o"
                disabled={pg < 2}
                onClick={() => setPg(pg - 1)}
              >
                Prev
              </button>{" "}
              <button
                className="btn o"
                disabled={pg * 25 >= d.total}
                onClick={() => setPg(pg + 1)}
              >
                Next
              </button>
            </span>
          </div>
        )}
      </div>
      {sel && <LeadModal id={sel} onClose={() => setSel()} onChange={reload} />}
    </>
  );
}
function LeadModal({ id, onClose, onChange }) {
  const { user, toast, ask } = useA(),
    adm = user.role === "admin",
    [d, e, rl] = useGet("/leads/" + id),
    [pm, , rp] = useGet(adm ? `/leads/${id}/payments` : null),
    [invs, , ri] = useGet(adm ? `/invoices/lead/${id}` : null),
    [f, setF] = useState({ fd: "", nt: "", fee: "", amt: "", note: "", method: "Bank transfer", ref: "", invoiceId: "" }),
    [ed, setEd] = useState(false),
    [reqInv, setReqInv] = useState(false);
  useEffect(() => {
    if (d) {
      const l = d.lead;
      setF((x) => ({
        ...x,
        fd: l.followUpDate || "",
        nt: (adm ? l.adminNotes : l.notes) || "",
        fee: l.feeCents != null ? String(l.feeCents / 100) : "",
      }));
    }
  }, [d]);
  useEffect(() => {
    if (invs?.invoices) {
      const open = invs.invoices.filter((i) => !i.voided && ["requested", "partial"].includes(i.status));
      if (open.length === 1) {
        setF((x) => (x.invoiceId ? x : { ...x, invoiceId: open[0]._id }));
      }
    }
  }, [invs]);
  if (!d)
    return (
      <Modal onClose={onClose}>
        <Load d={d} e={e} />
      </Modal>
    );
  const l = d.lead,
    edit = !adm && ["pending", "follow_up"].includes(l.status),
    set = (k) => (x) => setF({ ...f, [k]: x.target.value }),
    run = async (fn) => {
      try {
        await fn();
        rl();
        rp();
        ri && ri();
        onChange();
      } catch (x) {
        toast(x.message);
      }
    };
  const setS = (st) =>
    run(async () => {
      await api(`/leads/${id}/status`, {
        method: "PATCH",
        body: {
          status: st,
          ...(st === "follow_up" && { followUpDate: f.fd }),
          ...(f.nt && { reason: f.nt }),
        },
      });
      toast("Status: " + LB[st]);
    });
  const post = (body) => api(`/leads/${id}/payments`, { method: "POST", body }),
    addPay = () =>
      run(async () => {
        const b = {
          amountCents: Math.round(parseFloat(f.amt) * 100),
          date: ago(0),
          note: f.note || undefined,
          method: f.method || undefined,
          reference: f.ref || undefined,
          invoiceId: f.invoiceId || undefined,
        };
        try {
          await post(b);
        } catch (x) {
          if (
            x.data?.code === "OVERPAY" &&
            confirm("This is more than the agreed fee. Record anyway?")
          )
            await post({ ...b, confirmOver: true });
          else throw x;
        }
        toast("Payment recorded");
        setF({ ...f, amt: "", note: "", ref: "", invoiceId: "" });
        ri && ri();
      });
  const paid = l.paidCents || 0,
    pc = l.feeCents ? Math.min(100, Math.round((paid / l.feeCents) * 100)) : 0,
    cur = l.currency;
  const downloadFinal = async () => {
    try {
      const res = await api("/invoices/final", {
        method: "POST",
        body: { leadId: l._id || l.id },
      });
      await downloadBlob(`/invoices/${res.invoice._id}/pdf`, `Final-Invoice-${res.invoice.number}.pdf`);
      toast("Final Paid Invoice downloaded");
      ri && ri();
    } catch (err) {
      toast(err.message);
    }
  };
  const getReceipt = async (p) => {
    try {
      const res = await api(`/invoices/from-payment/${p._id}`, { method: "POST" });
      await downloadBlob(`/invoices/${res.invoice._id}/pdf`, `Receipt-${res.invoice.number}.pdf`);
      toast("Receipt downloaded");
      rp();
      ri && ri();
    } catch (err) {
      toast(err.message);
    }
  };
  const copyMsg = (inv) => {
    const contact = l.contact || "there";
    const num = inv.number;
    const due = $$(inv.amountDueCents, cur);
    const alreadyPaid = inv.alreadyPaidCents ?? (l.paidCents || 0);
    const remCents = inv.status === 'paid'
      ? Math.max(0, (l.feeCents || 0) - (l.paidCents || 0))
      : Math.max(0, (l.feeCents || 0) - alreadyPaid - (inv.amountDueCents || 0));
    const rem = $$(remCents, cur);
    const msg = `Hi ${contact}, please find invoice ${num}. Amount due now: ${due}. Remaining after payment: ${rem}.`;
    navigator.clipboard?.writeText(msg);
    toast("Client message copied to clipboard");
  };
  if (ed)
    return (
      <Modal onClose={() => setEd(false)}>
        <LeadForm
          lead={l}
          onDone={() => {
            setEd(false);
            rl();
            onChange();
          }}
        />
      </Modal>
    );
  return (
    <Modal onClose={onClose}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <h3 style={{ margin: 0 }}>{l.company}</h3>
        <span>
          <SB s={l.status} />{" "}
          {(adm || edit) && (
            <button className="btn o" onClick={() => setEd(true)}>
              Edit details
            </button>
          )}
        </span>
      </div>
      <div className="fg" style={{ margin: "16px 0", fontSize: 13 }}>
        {[
          ["Contact", l.contact],
          ["Job Title", l.jobTitle],
          ["Phone", l.phone],
          ["Email", l.email || "-"],
          ["Address", l.address],
          ["Website", l.website || "-"],
          ["Meeting", `${l.meetingDate} ${l.meetingTime} (${l.timeZone})`],
          ["Agent", l.agent?.name],
          ["Follow-up", l.followUpDate || "None"],
          ["Notes", l.notes || "-"],
        ].map((x) => (
          <div key={x[0]}>
            <label>{x[0]}</label>
            {x[1]}
          </div>
        ))}
      </div>
      {adm && (
        <>
          <div className="fg">
            <div>
              <label>Follow-up date</label>
              <input type="date" value={f.fd} onChange={set("fd")} />
            </div>
            <div>
              <label>Admin note / reason</label>
              <input value={f.nt} onChange={set("nt")} />
            </div>
          </div>
          <div
            style={{ display: "flex", gap: 8, marginTop: 16, flexWrap: "wrap" }}
          >
            <button className="btn G" onClick={() => setS("passed")}>
              Pass
            </button>
            <button className="btn A" onClick={() => setS("follow_up")}>
              Keep in Follow-up
            </button>
            <button className="btn R" onClick={() => setS("failed")}>
              Fail
            </button>
          </div>
        </>
      )}
      {edit && (
        <>
          <label style={{ fontSize: 12, fontWeight: 700 }}>Notes</label>
          <textarea value={f.nt} onChange={set("nt")} />
          <br />
          <br />
          <button
            className="btn"
            onClick={() =>
              run(async () => {
                await api("/leads/" + id, {
                  method: "PATCH",
                  body: { notes: f.nt },
                });
                toast("Lead updated");
              })
            }
          >
            Save changes
          </button>
        </>
      )}
      {!adm && !edit && (
        <p style={{ color: "#A3AED0" }}>
          Locked: only the admin can edit this lead now.
        </p>
      )}
      {adm && l.status === "passed" && (
        <>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "18px 0 8px" }}>
            <h4 style={{ margin: 0 }}>
              Payment <PB s={l.payStatus} />
            </h4>
            <div>
              {l.feeCents > paid && (
                <button className="btn o" style={{ padding: "4px 10px", fontSize: 12, marginRight: 8 }} onClick={() => setReqInv(true)}>
                  Request invoice
                </button>
              )}
              {paid >= l.feeCents && l.feeCents > 0 && (
                <button className="btn G" style={{ padding: "4px 10px", fontSize: 12 }} onClick={downloadFinal}>
                  Final Invoice (PDF)
                </button>
              )}
            </div>
          </div>
          <div className="fg" style={{ fontSize: 13 }}>
            <div>
              <label>Agreed fee</label>
              <b>{$$(l.feeCents, cur)}</b>
            </div>
            <div>
              <label>Paid</label>
              <b>{$$(paid, cur)}</b>
            </div>
            <div>
              <label>Due</label>
              <b style={{ color: l.feeCents > paid ? "var(--r)" : "var(--g)" }}>
                {$$(Math.max(0, l.feeCents - paid), cur)}
              </b>
            </div>
            <div>
              <label>Progress {pc}%</label>
              <div className="pb" style={{ marginTop: 8 }}>
                <i style={{ width: pc + "%" }} />
              </div>
            </div>
          </div>

          <div style={{ marginTop: 14 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
              <label style={{ fontSize: 12, fontWeight: 700, color: "var(--m)" }}>
                INVOICES & INSTALLMENTS ({invs?.invoices?.length || 0})
              </label>
              {l.feeCents > paid && (
                <button
                  className="btn o"
                  style={{ padding: "3px 8px", fontSize: 11 }}
                  onClick={() => setReqInv(true)}
                >
                  + Request invoice
                </button>
              )}
            </div>
            {invs?.invoices?.map((inv) => (
              <div
                key={inv._id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  background: "var(--bg)",
                  padding: "8px 10px",
                  borderRadius: 10,
                  marginBottom: 6,
                }}
              >
                <div>
                  <b>{inv.number}</b> <InvBadge s={inv.status} />{" "}
                  {inv.type === "final" && (
                    <small style={{ color: "var(--g)", fontWeight: 700 }}>FINAL</small>
                  )}
                  <div className="sub">
                    Due: {inv.dueDate} | Due: {$$(inv.amountDueCents, cur)} | Paid: {$$(inv.paidCents, cur)}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    className="btn o"
                    style={{ padding: "4px 8px", fontSize: 11 }}
                    onClick={() =>
                      downloadBlob(`/invoices/${inv._id}/pdf`, `Invoice-${inv.number}.pdf`)
                    }
                  >
                    PDF
                  </button>
                  <button
                    className="btn o"
                    style={{ padding: "4px 8px", fontSize: 11 }}
                    onClick={() => copyMsg(inv)}
                  >
                    Copy
                  </button>
                </div>
              </div>
            ))}
            {invs && !invs.invoices.length && (
              <div style={{ color: "#A3AED0", fontSize: 12 }}>No invoices created yet</div>
            )}
          </div>

          <div className="tl">
            {pm?.payments.map((p) => (
              <div
                key={p._id}
                style={{ textDecoration: p.voided ? "line-through" : "none" }}
              >
                {p.date}: {$$(p.amountCents, cur)}{" "}
                {p.method && <span className="chip" style={{ padding: "2px 6px", fontSize: 11 }}>{p.method}</span>}{" "}
                {p.reference && <small style={{ color: "var(--m)" }}>Ref: {p.reference} </small>}
                {p.note && `(${p.note})`}{" "}
                {!p.voided && (
                  <a
                    href="#"
                    style={{ marginRight: 8 }}
                    onClick={(ev) => {
                      ev.preventDefault();
                      getReceipt(p);
                    }}
                  >
                    receipt
                  </a>
                )}
                {!p.voided && (
                  <a
                    href="#"
                    onClick={(ev) => {
                      ev.preventDefault();
                      const r = prompt("Reason for voiding?");
                      if (r)
                        run(async () => {
                          const pw = await ask();
                          await api(`/payments/${p._id}/void`, {
                            method: "POST",
                            body: { reason: r, confirmPassword: pw },
                          });
                        });
                    }}
                  >
                    void
                  </a>
                )}
              </div>
            ))}
            {pm && !pm.payments.length && <div>No payments yet</div>}
          </div>
          <div className="fg">
            <div>
              <label>Agreed fee ({cur})</label>
              <input
                type="number"
                value={f.fee}
                onChange={set("fee")}
                onBlur={() =>
                  f.fee !== "" &&
                  run(() =>
                    api(`/leads/${id}/fee`, {
                      method: "PATCH",
                      body: { feeCents: Math.round(parseFloat(f.fee) * 100) },
                    }),
                  )
                }
              />
            </div>
            <div>
              <label>Add payment ({cur})</label>
              <input type="number" value={f.amt} onChange={set("amt")} />
            </div>
            <div>
              <label>Payment Method</label>
              <select value={f.method || "Bank transfer"} onChange={set("method")}>
                <option value="Bank transfer">Bank transfer</option>
                <option value="Apple Pay">Apple Pay</option>
                <option value="Payoneer">Payoneer</option>
                <option value="PayPal">PayPal</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label>Transaction Reference / ID</label>
              <input
                value={f.ref || ""}
                onChange={set("ref")}
                placeholder="e.g. TXN-12345, Interac ref"
              />
            </div>
            <div className="w">
              <label>Link to Open Invoice</label>
              <select value={f.invoiceId || ""} onChange={set("invoiceId")}>
                <option value="">None / Auto-select</option>
                {invs?.invoices
                  ?.filter((i) => !i.voided && ["requested", "partial"].includes(i.status))
                  .map((i) => (
                    <option key={i._id} value={i._id}>
                      {i.number} - Due {$$(i.amountDueCents, cur)} (Due {i.dueDate})
                    </option>
                  ))}
              </select>
            </div>
            <div className="w">
              <label>Note</label>
              <input
                value={f.note}
                onChange={set("note")}
                placeholder="e.g. bank transfer, Stripe"
              />
            </div>
          </div>
          <button className="btn G" style={{ marginTop: 10 }} onClick={addPay}>
            Record payment
          </button>
          <MarkDelivered lead={l} onDone={onChange} />
          {reqInv && (
            <RequestInvoiceModal
              lead={l}
              onClose={() => setReqInv(false)}
              onDone={() => {
                ri && ri();
                rl();
                rp();
              }}
            />
          )}
        </>
      )}
      <h4 style={{ margin: "18px 0 0" }}>Activity</h4>
      <div className="tl">
        {l.log.map((x, i) => (
          <div key={i}>
            {new Date(x.at).toLocaleString()} - {x.by}: {x.text}
          </div>
        ))}
      </div>
    </Modal>
  );
}
function LeadForm({ lead, onDone }) {
  const { user, toast } = useA(),
    adm = user.role === "admin",
    [us] = useGet(adm ? "/users" : null),
    [st] = useGet("/settings"),
    [f, setF] = useState(
      lead
        ? { ...lead, agentId: lead.agent?._id }
        : { country: "Canada", timeZone: "America/Toronto", currency: "CAD" },
    ),
    [err, setErr] = useState("");
  const set = (k) => (x) => setF({ ...f, [k]: x.target.value }),
    TZ = {
      Canada: ["America/Toronto", "CAD"],
      Australia: ["Australia/Sydney", "AUD"],
      "New Zealand": ["Pacific/Auckland", "NZD"],
      Bangladesh: ["Asia/Dhaka", "BDT"],
      Other: ["UTC", "USD"],
    };
  const submit = async (force) => {
    setErr("");
    try {
      if (lead) {
        const W = [
            "company",
            "contact",
            "jobTitle",
            "phone",
            "email",
            "address",
            "website",
            "country",
            "timeZone",
            "currency",
            "meetingDate",
            "meetingTime",
            "notes",
            "source",
            ...(adm && f.agentId && f.agentId !== lead.agent?._id
              ? ["agentId"]
              : []),
          ],
          b = {};
        W.forEach((k) => {
          if (f[k] !== undefined && f[k] !== null && f[k] !== "") b[k] = f[k];
        });
        await api("/leads/" + lead._id, { method: "PATCH", body: b });
        toast("Lead updated");
        return onDone();
      }
      const b = { ...f, ...(force && { force: true }) };
      Object.keys(b).forEach((k) => b[k] === "" && delete b[k]);
      await api("/leads", { method: "POST", body: b });
      toast(adm ? "Lead added" : "Lead submitted");
      location.hash = "leads";
    } catch (x) {
      if (
        x.data?.code === "DUPLICATE" &&
        confirm(
          "Possible duplicate lead" +
            (x.data.duplicates
              ? ": " + x.data.duplicates.map((d) => d.company).join(", ")
              : "") +
            ". Submit anyway?",
        )
      )
        return submit(true);
      setErr(x.message);
    }
  };
  const I = (l, k, t = "text", ph) => (
    <div>
      <label>{l}</label>
      <input type={t} placeholder={ph} value={f[k] || ""} onChange={set(k)} />
    </div>
  );
  return (
    <div className="card">
      <h3>{lead ? "Edit lead" : "SMM Appointment Submission"}</h3>
      <div className="fg">
        <div>
          <label>{adm ? "Assign to" : "Agent Name"}</label>
          {adm ? (
            <select value={f.agentId || ""} onChange={set("agentId")}>
              <option value="">{user.name} (Admin)</option>
              {us?.users
                .filter((u) => u.role === "agent" && u.isActive)
                .map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
            </select>
          ) : (
            <input value={user.name} disabled />
          )}
        </div>
        {I("Company Name *", "company")}
        {I("Contact Person *", "contact")}
        {I("Job Title *", "jobTitle")}
        {I("Phone Number * (international)", "phone", "tel", "+14165550123")}
        {I("Email Address", "email", "email")}
        {I("Business Address *", "address")}
        {I("Website", "website", "url", "https://")}
        <div>
          <label>Country</label>
          <select
            value={f.country}
            onChange={(x) =>
              setF({
                ...f,
                country: x.target.value,
                timeZone: TZ[x.target.value][0],
                currency: TZ[x.target.value][1],
              })
            }
          >
            {Object.keys(TZ).map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        {I("Client Time Zone", "timeZone")}
        <div>
          <label>Currency</label>
          <select value={f.currency} onChange={set("currency")}>
            <option>CAD</option>
            <option>AUD</option>
            <option>NZD</option>
            <option>BDT</option>
            <option>USD</option>
          </select>
        </div>
        <div>
          <label>Source</label>
          <select value={f.source || ""} onChange={set("source")}>
            <option value="">-</option>
            {st?.settings.sources?.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        {I("Meeting Date *", "meetingDate", "date")}
        {I("Meeting Time * (client time)", "meetingTime", "time")}
        <div className="w">
          <label>Notes</label>
          <textarea value={f.notes || ""} onChange={set("notes")} />
        </div>
      </div>
      <p className="err">{err}</p>
      <button className="btn" onClick={() => submit(false)}>
        {adm ? "Add lead" : "Submit lead"}
      </button>
    </div>
  );
}
function NewUser({ role, onClose, onDone }) {
  const [f, setF] = useState({ name: "", username: "", confirmPassword: "" }),
    [e, setE] = useState(""),
    set = (k) => (x) => setF({ ...f, [k]: x.target.value });
  const go = async () => {
    try {
      const r = await api("/users", {
        method: "POST",
        body: {
          name: f.name,
          username: f.username,
          role,
          ...(role === "admin" && { confirmPassword: f.confirmPassword }),
        },
      });
      onDone(r);
    } catch (x) {
      setE(x.message);
    }
  };
  return (
    <Modal onClose={onClose}>
      <h3>Create {role} account</h3>
      <label>Full name</label>
      <input value={f.name} onChange={set("name")} />
      <br />
      <br />
      <label>Username</label>
      <input value={f.username} onChange={set("username")} />
      <br />
      <br />
      {role === "admin" && (
        <>
          <label>Your password (to confirm)</label>
          <input
            type="password"
            value={f.confirmPassword}
            onChange={set("confirmPassword")}
          />
          <br />
          <br />
        </>
      )}
      <p className="err">{e}</p>
      <button className="btn" onClick={go}>
        Create and generate password
      </button>
    </Modal>
  );
}
function Agents() {
  const [d, e, rl] = useGet("/users"),
    [nu, setNu] = useState(),
    [cr, setCr] = useState();
  if (!d) return <Load d={d} e={e} />;
  const T = ({ rows, link }) => (
    <div className="tw">
      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Username</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((u) => (
            <tr key={u.id}>
              <td>
                {link ? (
                  <a href={"#agent/" + u.id}>{u.name}</a>
                ) : (
                  <b>{u.name}</b>
                )}
              </td>
              <td>@{u.username}</td>
              <td>
                <Badge
                  t={u.isActive ? "Active" : "Off"}
                  c={u.isActive ? "#05CD99" : "#EE5D50"}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  return (
    <>
      <div className="card" style={{ marginBottom: 18 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <h3>Team Members</h3>
          <button className="btn" onClick={() => setNu("agent")}>
            + Create agent
          </button>
        </div>
        <T rows={d.users.filter((u) => u.role === "agent")} link />
      </div>
      <div className="card">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginBottom: 12,
          }}
        >
          <h3>Administrators</h3>
          <button className="btn" onClick={() => setNu("admin")}>
            + Create admin
          </button>
        </div>
        <T rows={d.users.filter((u) => u.role === "admin")} />
      </div>
      {nu && (
        <NewUser
          role={nu}
          onClose={() => setNu()}
          onDone={(r) => {
            setNu();
            setCr({
              u: r.user.username,
              p: r.temporaryPassword,
              id: r.user.id,
              role: nu,
            });
            rl();
          }}
        />
      )}
      {cr && (
        <Creds
          title={
            cr.role === "agent"
              ? "Agent created, profile ready"
              : "Admin created"
          }
          u={cr.u}
          p={cr.p}
          onClose={() => {
            setCr();
            if (cr.role === "agent") location.hash = "agent/" + cr.id;
          }}
        />
      )}
    </>
  );
}
function Profile({ id }) {
  const { user, toast, ask } = useA(),
    adm = user.role === "admin",
    [d, e, rl] = useGet("/analytics/agent/" + id),
    [at, , ra] = useGet(`/attendance/${id}?from=${ago(70)}`),
    [cr, setCr] = useState();
  if (!d) return <Load d={d} e={e} />;
  const a = d.agent,
    s = d.stats,
    m = {};
  at?.records.forEach((r) => (m[r.date] = r.status));
  const AC = {
    P: ["#05CD99", "Present"],
    L: ["#FFB547", "Late"],
    A: ["#EE5D50", "Absent"],
  };
  const mark = async (date, st) => {
      try {
        await api(`/attendance/${id}/${date}`, {
          method: "PUT",
          body: { status: st },
        });
        ra();
        rl();
        toast("Attendance saved");
      } catch (x) {
        toast(x.message);
      }
    },
    act = (fn) => async () => {
      try {
        await fn();
      } catch (x) {
        toast(x.message);
      }
    };
  return (
    <>
      <div
        className="card"
        style={{
          display: "flex",
          gap: 16,
          alignItems: "center",
          flexWrap: "wrap",
          marginBottom: 18,
        }}
      >
        <div className="av" style={{ width: 64, height: 64, fontSize: 22 }}>
          {ini(a.name)}
        </div>
        <div style={{ flex: 1 }}>
          <h3 style={{ margin: 0 }}>{a.name}</h3>
          <small style={{ color: "#A3AED0" }}>
            @{a.username} - {a.isActive ? "Active" : "Deactivated"}
          </small>
        </div>
        {adm && (
          <>
            <button
              className="btn o"
              onClick={act(async () => {
                const pw = await ask();
                const r = await api(`/users/${id}/reset-password`, {
                  method: "POST",
                  body: { confirmPassword: pw },
                });
                setCr(r.temporaryPassword);
              })}
            >
              Reset password
            </button>
            <button
              className={"btn " + (a.isActive ? "R" : "G")}
              onClick={act(async () => {
                await api(`/users/${id}/status`, {
                  method: "PATCH",
                  body: { isActive: !a.isActive },
                });
                rl();
              })}
            >
              {a.isActive ? "Deactivate" : "Activate"}
            </button>
          </>
        )}
      </div>
      <AgentSheets id={id} adm={adm} />
      <div className="g k">
        <KC i="chart" l="Leads Submitted" v={s.total} />
        <KC i="ck" l="Passed" v={s.passed} />
        <KC i="x" l="Failed / Lost" v={s.failed} />
        <KC i="fu" l="Follow-up Leads" v={s.follow_up} />
      </div>
      <div className="g k">
        <KC i="list" l="Pending" v={s.pending} />
        <KC i="ph" l="Calls Today" v={d.callsToday} />
        <KC i="ph" l="Calls This Month" v={d.callsMonth} />
        <KC i="chart" l="Pass Rate" v={s.passRate + "%"} />
      </div>
      <div className="g g3">
        <div className="card">
          <h3>Lead Status</h3>
          <Donut
            total={s.total}
            items={Object.keys(LB).map((k) => [LB[k], s[k], SC[k]])}
          />
        </div>
        <div className="card">
          <h3>Monthly Target</h3>
          <p style={{ color: "#A3AED0" }}>
            {s.total} of {a.monthlyTarget} leads
          </p>
          <div className="pb">
            <i
              style={{
                width:
                  Math.min(100, Math.round((s.total / a.monthlyTarget) * 100)) +
                  "%",
              }}
            />
          </div>
          <h3 style={{ marginTop: 24 }}>Attendance (14 days)</h3>
          <div className="dots">
            {[...Array(14)].map((_, i) => {
              const dt = ago(13 - i),
                st = m[dt],
                c = st ? AC[st][0] : "#A3AED0";
              return (
                <i
                  key={dt}
                  title={`${dt}: ${st ? AC[st][1] : "Not marked"}`}
                  style={{ background: c, cursor: adm ? "pointer" : "default" }}
                  onClick={
                    adm
                      ? () => mark(dt, { P: "L", L: "A", A: "P" }[st] || "P")
                      : undefined
                  }
                />
              );
            })}
          </div>
          <div className="lg">
            <span>
              <i style={{ background: "#05CD99" }} />
              Present {d.attendance.P}
            </span>
            <span>
              <i style={{ background: "#FFB547" }} />
              Late {d.attendance.L}
            </span>
            <span>
              <i style={{ background: "#EE5D50" }} />
              Absent {d.attendance.A}
            </span>
            <span>
              <i style={{ background: "#A3AED0" }} />
              Not marked
            </span>
          </div>
          {adm ? (
            <>
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <button className="btn G" onClick={() => mark(ago(0), "P")}>
                  Present
                </button>
                <button className="btn A" onClick={() => mark(ago(0), "L")}>
                  Late
                </button>
                <button className="btn R" onClick={() => mark(ago(0), "A")}>
                  Absent
                </button>
              </div>
              <small style={{ color: "#A3AED0" }}>
                Mark today. Click a day square to change it.
              </small>
            </>
          ) : (
            <p className="lg">
              Attendance is marked by your admin (view only).
            </p>
          )}
        </div>
      </div>
      <div className="g g2">
        <div className="card">
          <h3>Lead Trend</h3>
          <Area rows={d.series} />
        </div>
        <div className="card">
          <h3>Weekly Leads</h3>
          <Stack groups={G(d.weekly, (r) => r.date.slice(8))} />
        </div>
      </div>
      <ProfileExtras
        id={id}
        agent={a}
        adm={adm}
        att={m}
        mark={mark}
        reload={() => {
          rl();
          ra();
        }}
      />
      {cr && (
        <Creds
          title="Password reset"
          u={a.username}
          p={cr}
          onClose={() => setCr()}
        />
      )}
    </>
  );
}
function Payments() {
  const [tab, setTab] = useState(""),
    [d, e, rl] = useGet("/payments" + (tab ? "?pay=" + tab : "")),
    [sel, setSel] = useState();
  if (!d) return <Load d={d} e={e} />;
  const sum = (k) => d.totals.reduce((a, t) => a + t[k], 0),
    all = sum("clients");
  return (
    <>
      {d.totals.map((t) => (
        <div className="g k" key={t.currency}>
          <KC
            i="chart"
            l={`Total Billed (${t.currency})`}
            v={$$(t.billed, t.currency)}
          />
          <KC
            i="ck"
            l="Collected"
            v={$$(t.collected, t.currency)}
            x={
              <span className="up">
                {t.billed ? Math.round((t.collected / t.billed) * 100) : 0}%
              </span>
            }
          />
          <KC i="fu" l="Outstanding" v={$$(t.outstanding, t.currency)} />
          <KC
            i="users"
            l="Clients Fully Paid"
            v={`${t.fullyPaid} / ${t.clients}`}
          />
        </div>
      ))}
      <div className="g g2">
        <div className="card">
          <h3>Client Payments</h3>
          <div className="tabs">
            {[
              ["", "All", all],
              ["paid", "Fully paid", sum("fullyPaid")],
              ["partial", "Partially paid", sum("partial")],
              ["unpaid", "Unpaid", sum("unpaid")],
            ].map((t) => (
              <button
                key={t[0]}
                className={"tab" + (tab === t[0] ? " on" : "")}
                onClick={() => setTab(t[0])}
              >
                {t[1]} ({t[2]})
              </button>
            ))}
          </div>
          <div className="tw">
            <table>
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Agent</th>
                  <th>Fee</th>
                  <th>Paid</th>
                  <th>Due</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.leads.map((l) => (
                  <tr key={l._id} className="cl" onClick={() => setSel(l._id)}>
                    <td>
                      <b>{l.company}</b>
                    </td>
                    <td>{l.agent?.name}</td>
                    <td>{$$(l.feeCents, l.currency)}</td>
                    <td>{$$(l.paidCents, l.currency)}</td>
                    <td>
                      {$$(Math.max(0, l.feeCents - l.paidCents), l.currency)}
                    </td>
                    <td>
                      <PB s={l.payStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className="card">
          <h3>Collection Status</h3>
          <Donut
            total={all}
            items={[
              ["Fully paid", sum("fullyPaid"), "#05CD99"],
              ["Partial", sum("partial"), "#FFB547"],
              ["Unpaid", sum("unpaid"), "#EE5D50"],
            ]}
          />
        </div>
      </div>
      {sel && <LeadModal id={sel} onClose={() => setSel()} onChange={rl} />}
    </>
  );
}
function Audit() {
  const [d, e] = useGet("/audit");
  if (!d) return <Load d={d} e={e} />;
  return (
    <div className="card">
      <h3>Audit Log</h3>
      <div className="tw">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>IP</th>
            </tr>
          </thead>
          <tbody>
            {d.logs.map((l) => (
              <tr key={l._id}>
                <td>{new Date(l.createdAt).toLocaleString()}</td>
                <td>{l.actor?.name || "-"}</td>
                <td>{l.action}</td>
                <td className="sub">{l.target}</td>
                <td className="sub">{l.ip}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
