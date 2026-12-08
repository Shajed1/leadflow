import { Router } from "express";
import express from "express";
import { z } from "zod";
import mongoose from "mongoose";
import {
  Lead,
  User,
  Attendance,
  CallLog,
  AuditLog,
  Payment,
  Notification,
  Settings,
  DailyCalls,
  Sheet,
} from "./models.js";
import { auth, role, stepUp } from "./auth.js";
import { v, rl, audit, notify } from "./security.js";
const idStr = z.string().regex(/^[a-f\d]{24}$/i),
  D = z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  adm = (q) => Boolean(q.user && (q.user.role === "admin" || q.user.role === "superadmin" || q.user.isSuperAdmin)),
  OID = (x) => new mongoose.Types.ObjectId(x),
  today = () => new Date().toISOString().slice(0, 10),
  ago = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
export const attR = Router(),
  shR = Router(),
  callR = Router(),
  anR = Router(),
  auR = Router();
[attR, callR, anR, auR, shR].forEach((x) => x.use(auth));
attR.put(
  "/:id/:date",
  role("admin"),
  rl(60),
  v(z.object({ id: idStr, date: D }), "params"),
  v(z.object({ status: z.enum(["P", "L", "A"]) }).strict()),
  async (q, s) => {
    if (q.params.date > today())
      return s.status(400).json({ error: "Cannot mark a future date" });
    if (!(await User.exists({ _id: q.params.id, role: "agent" })))
      return s.sendStatus(404);
    const a = await Attendance.findOneAndUpdate(
      { agent: q.params.id, date: q.params.date },
      { $set: { status: q.body.status, markedBy: q.user.id } },
      { upsert: true, new: true },
    );
    await audit(q, "attendance_marked", q.params.id, {
      date: q.params.date,
      status: q.body.status,
    });
    s.json({ attendance: a });
  },
);
attR.get(
  "/:id",
  v(z.object({ id: idStr }), "params"),
  v(z.object({ from: D.optional(), to: D.optional() }).strict(), "query"),
  async (q, s) => {
    if (!adm(q) && q.params.id !== q.user.id) return s.sendStatus(404);
    s.json({
      records: await Attendance.find({
        agent: q.params.id,
        date: mongoose.trusted({
          $gte: q.query.from || ago(30),
          $lte: q.query.to || today(),
        }),
      })
        .sort("date")
        .select("date status -_id"),
    });
  },
);
callR.post(
  "/",
  role("agent"),
  rl(60),
  v(
    z
      .object({
        leadId: idStr.optional(),
        outcome: z.enum([
          "connected",
          "no_answer",
          "follow_up",
          "not_interested",
        ]),
        durationSec: z.number().int().min(0).max(36000).optional(),
        note: z.string().max(300).optional(),
      })
      .strict(),
  ),
  async (q, s) => {
    const { leadId, ...d } = q.body;
    if (
      leadId &&
      !(await Lead.exists({ _id: leadId, agent: q.user.id, deleted: false }))
    )
      return s.sendStatus(404);
    s.status(201).json({
      call: await CallLog.create({ ...d, lead: leadId, agent: q.user.id }),
    });
  },
);
const monthStart = () => today().slice(0, 8) + "01";
const dayAfter = (d) => new Date(new Date(d + "T00:00:00Z").getTime() + 864e5);
// Calls per agent between two dates (YYYY-MM-DD, inclusive).
// = daily counts entered by agents + old one-by-one CallLog rows (kept so history is not lost)
const callsBy = async (from, to, agent) => {
  const dm = { date: { $gte: from, $lte: to } },
    lm = {
      createdAt: { $gte: new Date(from + "T00:00:00Z"), $lt: dayAfter(to) },
    };
  if (agent) {
    dm.agent = OID(agent);
    lm.agent = OID(agent);
  }
  const [a, b] = await Promise.all([
    DailyCalls.aggregate([
      { $match: dm },
      { $group: { _id: "$agent", n: { $sum: "$count" } } },
    ]),
    CallLog.aggregate([
      { $match: lm },
      { $group: { _id: "$agent", n: { $sum: 1 } } },
    ]),
  ]);
  const m = new Map();
  [...a, ...b].forEach((x) =>
    m.set(String(x._id), (m.get(String(x._id)) || 0) + x.n),
  );
  return m;
};
const sumMap = (m) => [...m.values()].reduce((t, n) => t + n, 0);

// Agent sets (or edits) how many calls he completed on a day
callR.put(
  "/daily",
  role("agent"),
  rl(120),
  v(
    z.object({ date: D, count: z.number().int().min(0).max(5000) }).strict(),
  ),
  async (q, s) => {
    if (q.body.date > today() || q.body.date < ago(14))
      return s
        .status(400)
        .json({ error: "You can only set calls for today or the last 14 days" });
    const r = await DailyCalls.findOneAndUpdate(
      { agent: q.user.id, date: q.body.date },
      { $set: { count: q.body.count } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    s.json({ daily: { date: r.date, count: r.count } });
  },
);
callR.get("/daily/:id", v(z.object({ id: idStr }), "params"), async (q, s) => {
  if (!adm(q) && q.params.id !== q.user.id) return s.sendStatus(404);
  s.json({
    days: await DailyCalls.find({
      agent: q.params.id,
      date: mongoose.trusted({ $gte: ago(29), $lte: today() }),
    })
      .sort("-date")
      .select("date count -_id"),
  });
});

const stat = async (m) => {
  const a = await Lead.aggregate([
      { $match: { deleted: false, ...m } },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]),
    o = { pending: 0, passed: 0, failed: 0, follow_up: 0 };
  a.forEach((x) => (o[x._id] = x.n));
  o.total = o.pending + o.passed + o.failed + o.follow_up;
  o.passRate = o.total ? Math.round((o.passed / o.total) * 100) : 0;
  return o;
};
const series = async (m, n = 14) => {
  const since = new Date(Date.now() - (n - 1) * 864e5);
  since.setUTCHours(0, 0, 0, 0);
  const a = await Lead.aggregate([
    { $match: { deleted: false, ...m, createdAt: { $gte: since } } },
    {
      $group: {
        _id: {
          d: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt" } },
          s: "$status",
        },
        n: { $sum: 1 },
      },
    },
  ]);
  return [...Array(n)].map((_, i) => {
    const d = ago(n - 1 - i),
      row = {
        date: d,
        submitted: 0,
        passed: 0,
        failed: 0,
        follow_up: 0,
        pending: 0,
      };
    a.filter((x) => x._id.d === d).forEach((x) => {
      row[x._id.s] = x.n;
      row.submitted += x.n;
    });
    return row;
  });
};
const cnt = (c) => ({ $sum: { $cond: [{ $eq: ["$payStatus", c] }, 1, 0] } });
anR.get("/admin", role("admin"), async (q, s) => {
  const [st, ser, agents, by, money, fu, meet, calls, att, callsT] =
    await Promise.all([
    stat({}),
    series({}),
    User.find({ role: "agent", isActive: true }).select("name username"),
    Lead.aggregate([
      { $match: { deleted: false } },
      { $group: { _id: { a: "$agent", s: "$status" }, n: { $sum: 1 } } },
    ]),
    Lead.aggregate([
      { $match: { deleted: false, status: "passed" } },
      {
        $group: {
          _id: "$currency",
          billed: { $sum: "$feeCents" },
          collected: { $sum: "$paidCents" },
          clients: { $sum: 1 },
          fullyPaid: cnt("paid"),
          partial: cnt("partial"),
          unpaid: cnt("unpaid"),
        },
      },
    ]),
    Lead.find({ deleted: false, status: "follow_up" })
      .sort("followUpDate")
      .limit(5)
      .select("company followUpDate agent")
      .populate("agent", "name"),
    Lead.countDocuments({ deleted: false, meetingDate: today() }),
    callsBy(monthStart(), today()),
    Attendance.aggregate([
      { $match: { date: { $gte: ago(30) } } },
      {
        $group: {
          _id: "$agent",
          p: { $sum: { $cond: [{ $ne: ["$status", "A"] }, 1, 0] } },
          n: { $sum: 1 },
        },
      },
    ]),
    callsBy(today(), today()),
  ]);
  const byAgent = agents
    .map((a) => {
      const r = {
        id: a.id,
        name: a.name,
        pending: 0,
        passed: 0,
        failed: 0,
        follow_up: 0,
        total: 0,
      };
      by.filter((x) => String(x._id.a) === a.id).forEach((x) => {
        r[x._id.s] = x.n;
        r.total += x.n;
      });
      const t = att.find((x) => String(x._id) === a.id);
      return {
        ...r,
        passRate: r.total ? Math.round((r.passed / r.total) * 100) : 0,
        calls: calls.get(a.id) || 0,
        callsToday: callsT.get(a.id) || 0,
        attendancePct: t ? Math.round((t.p / t.n) * 100) : 0,
      };
    })
    .sort((a, b) => b.passed - a.passed);
  s.json({
    stats: st,
    series: ser,
    weekly: ser.slice(-7),
    byAgent,
    money,
    upcomingFollowUps: fu,
    todaysMeetings: meet,
    activeAgents: agents.length,
    callsToday: sumMap(callsT),
  });
});
anR.get("/agent/:id", v(z.object({ id: idStr }), "params"), async (q, s) => {
  if (!adm(q) && q.params.id !== q.user.id) return s.sendStatus(404);
  const u = await User.findOne({ _id: q.params.id, role: "agent" });
  if (!u) return s.sendStatus(404);
  const m = { agent: OID(u.id) };
  const [st, ser, cAll, cMonth, cToday, att] = await Promise.all([
    stat(m),
    series(m),
    callsBy("2000-01-01", today(), u.id),
    callsBy(monthStart(), today(), u.id),
    callsBy(today(), today(), u.id),
    Attendance.aggregate([
      { $match: { agent: OID(u.id), date: { $gte: ago(30) } } },
      { $group: { _id: "$status", n: { $sum: 1 } } },
    ]),
  ]);
  const a = { P: 0, L: 0, A: 0 };
  att.forEach((x) => (a[x._id] = x.n));
  s.json({
    agent: {
      id: u.id,
      name: u.name,
      username: u.username,
      isActive: u.isActive,
      monthlyTarget: u.monthlyTarget,
    },
    stats: st,
    series: ser,
    weekly: ser.slice(-7),
    calls: cAll.get(u.id) || 0,
    callsMonth: cMonth.get(u.id) || 0,
    callsToday: cToday.get(u.id) || 0,
    attendance: a,
  });
});
auR.get(
  "/",
  role("admin"),
  v(
    z
      .object({
        action: z.string().max(40).optional(),
        page: z.coerce.number().int().min(1).max(1000).default(1),
      })
      .strict(),
    "query",
  ),
  async (q, s) => {
    const f = q.query.action ? { action: q.query.action } : {};
    s.json({
      logs: await AuditLog.find(f)
        .sort("-createdAt")
        .skip((q.query.page - 1) * 50)
        .limit(50)
        .populate("actor", "name username"),
    });
  },
);

callR.get("/:id", v(z.object({ id: idStr }), "params"), async (q, s) => {
  if (!adm(q) && q.params.id !== q.user.id) return s.sendStatus(404);
  s.json({
    calls: await CallLog.find({ agent: q.params.id })
      .sort("-createdAt")
      .limit(20)
      .populate("lead", "company"),
  });
});
// Report for a day / week (Mon-Sun) / month that contains `date` (any past day)
const rangeOf = (period, date) => {
  const base = new Date(date + "T00:00:00Z");
  let from = new Date(base),
    to = new Date(base);
  if (period === "week") {
    from.setUTCDate(base.getUTCDate() - ((base.getUTCDay() + 6) % 7));
    to = new Date(from);
    to.setUTCDate(from.getUTCDate() + 6);
  }
  if (period === "month") {
    from.setUTCDate(1);
    to = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 0));
  }
  const f = from.toISOString().slice(0, 10);
  let t = to.toISOString().slice(0, 10);
  if (t > today()) t = today();
  return [f, t];
};
anR.get(
  "/report",
  role("admin"),
  v(
    z
      .object({
        period: z.enum(["day", "week", "month"]),
        date: D.optional(),
      })
      .strict(),
    "query",
  ),
  async (q, s) => {
    const date = q.query.date && q.query.date <= today() ? q.query.date : today(),
      [from, to] = rangeOf(q.query.period, date),
      gte = new Date(from + "T00:00:00Z"),
      lt = dayAfter(to);
    const [by, pays, calls, agents] = await Promise.all([
      Lead.aggregate([
        { $match: { deleted: false, createdAt: { $gte: gte, $lt: lt } } },
        { $group: { _id: { a: "$agent", s: "$status" }, n: { $sum: 1 } } },
      ]),
      Payment.aggregate([
        { $match: { voided: false, createdAt: { $gte: gte, $lt: lt } } },
        {
          $lookup: {
            from: "leads",
            localField: "lead",
            foreignField: "_id",
            as: "l",
          },
        },
        { $unwind: "$l" },
        {
          $group: {
            _id: "$l.currency",
            total: { $sum: "$amountCents" },
            n: { $sum: 1 },
          },
        },
      ]),
      callsBy(from, to),
      User.find({ role: "agent" }).select("name"),
    ]);
    const rows = agents.map((a) => {
      const r = {
        name: a.name,
        total: 0,
        passed: 0,
        failed: 0,
        follow_up: 0,
        pending: 0,
        calls: calls.get(a.id) || 0,
      };
      by.filter((x) => String(x._id.a) === a.id).forEach((x) => {
        r[x._id.s] = x.n;
        r.total += x.n;
      });
      return r;
    });
    s.json({
      period: q.query.period,
      date,
      from,
      to,
      rows,
      totals: rows.reduce(
        (t, r) => ({
          total: t.total + r.total,
          passed: t.passed + r.passed,
          failed: t.failed + r.failed,
          follow_up: t.follow_up + r.follow_up,
        }),
        { total: 0, passed: 0, failed: 0, follow_up: 0 },
      ),
      payments: pays,
      calls: sumMap(calls),
    });
  },
);

// ---- Call sheets: admin assigns a sheet NAME (+ link + serial range) to an agent.
// Only this small record is stored; the sheet rows stay in Google Sheets / Excel.
const serialsOk = (t) =>
  t
    .split(",")
    .map((x) => x.trim().split(/\s*-\s*/).map(Number))
    .every((r) => r.length === 1 || r[0] <= r[1]);
const sheetBase = z.object({
  name: z.string().trim().min(1).max(120),
  link: z
    .string()
    .trim()
    .max(500)
    .url()
    .refine((u) => /^https?:\/\//i.test(u), "Link must start with http(s)://")
    .optional()
    .or(z.literal("")),
  serials: z
    .string()
    .trim()
    .max(120)
    .regex(
      /^\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*$/,
      "Use serial ranges like 1-50, 200-350",
    )
    .refine(serialsOk, "Each range must go from a smaller to a larger number")
    .optional()
    .or(z.literal("")),
  note: z.string().trim().max(300).optional(),
  active: z.boolean().optional(),
});
const shOut = (x) => ({
  _id: x.id,
  agent: x.agent,
  name: x.name,
  link: x.link || "",
  serials: x.serials || "",
  note: x.note || "",
  active: x.active,
  createdAt: x.createdAt,
});
shR.get(
  "/",
  v(z.object({ agent: idStr.optional() }).strict(), "query"),
  async (q, s) => {
    const f = adm(q)
      ? q.query.agent
        ? { agent: q.query.agent }
        : {}
      : { agent: q.user.id, active: true };
    s.json({
      sheets: (
        await Sheet.find(f)
          .sort("-createdAt")
          .limit(500)
          .populate("agent", "name username")
      ).map(shOut),
    });
  },
);
shR.post(
  "/",
  role("admin"),
  rl(60),
  v(sheetBase.extend({ agentId: idStr }).strict()),
  async (q, s) => {
    const { agentId, ...d } = q.body;
    if (!(await User.exists({ _id: agentId, role: "agent", isActive: true })))
      return s.status(400).json({ error: "Unknown agent" });
    const x = await Sheet.create({
      ...d,
      link: d.link || undefined,
      serials: d.serials || undefined,
      agent: agentId,
      assignedBy: q.user.id,
    });
    await audit(q, "sheet_assigned", agentId, { name: d.name, serials: d.serials });
    notify(
      agentId,
      `New call sheet assigned: ${d.name}${d.serials ? " (serial " + d.serials + ")" : ""}`,
    );
    s.status(201).json({ sheet: shOut(x) });
  },
);
shR.patch(
  "/:id",
  role("admin"),
  rl(60),
  v(z.object({ id: idStr }), "params"),
  v(sheetBase.extend({ agentId: idStr }).partial().strict()),
  async (q, s) => {
    const x = await Sheet.findById(q.params.id);
    if (!x) return s.sendStatus(404);
    const { agentId, ...d } = q.body;
    if (agentId) {
      if (!(await User.exists({ _id: agentId, role: "agent", isActive: true })))
        return s.status(400).json({ error: "Unknown agent" });
      x.agent = agentId;
    }
    ["name", "link", "serials", "note", "active"].forEach((k) => {
      if (d[k] !== undefined) x[k] = d[k] === "" ? undefined : d[k];
    });
    await x.save();
    await audit(q, "sheet_updated", x.id, { name: x.name });
    if (agentId || d.serials !== undefined)
      notify(
        x.agent,
        `Call sheet updated: ${x.name}${x.serials ? " (serial " + x.serials + ")" : ""}`,
      );
    s.json({ sheet: shOut(x) });
  },
);
shR.delete(
  "/:id",
  role("admin"),
  rl(60),
  v(z.object({ id: idStr }), "params"),
  async (q, s) => {
    const x = await Sheet.findByIdAndDelete(q.params.id);
    if (!x) return s.sendStatus(404);
    await audit(q, "sheet_deleted", x.id, { name: x.name });
    s.json({ ok: true });
  },
);
export const setR = Router(),
  noR = Router();
setR.use(auth);
noR.use(auth);
const getSet = () =>
  Settings.findOneAndUpdate(
    { key: "main" },
    { $setOnInsert: { key: "main" } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );
setR.get("/", async (q, s) => {
  const d = await getSet();
  s.json({
    settings: adm(q)
      ? d
      : {
          agencyName: d.agencyName,
          agencyTimeZone: d.agencyTimeZone,
          sources: d.sources,
          tags: d.tags,
        },
  });
});
setR.put(
  "/",
  role("admin"),
  v(
    z
      .object({
        agencyName: z.string().min(1).max(80).optional(),
        agencyTimeZone: z.string().max(60).optional(),
        defaultFeeCents: z.number().int().min(0).max(1e9).optional(),
        sources: z.array(z.string().max(40)).max(30).optional(),
        tags: z.array(z.string().max(30)).max(30).optional(),
        companyLegalName: z.string().max(120).optional(),
        companyAddress: z.string().max(240).optional(),
        companyEmail: z.string().email().max(120).optional().or(z.literal("")),
        companyPhone: z.string().max(40).optional(),
        companyWebsite: z.string().url().max(200).optional().or(z.literal("")),
        taxNumber: z.string().max(60).optional(),
        taxLabel: z.string().max(30).optional(),
        taxRatePct: z.number().min(0).max(100).optional(),
        invoiceFooter: z.string().max(500).optional(),
        defaultDueDays: z.number().int().min(1).max(90).optional(),
        issuedBy: z.string().max(80).optional(),
      })
      .strict(),
  ),
  async (q, s) => {
    const d = await Settings.findOneAndUpdate(
      { key: "main" },
      { $set: q.body },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    await audit(q, "settings_updated");
    s.json({ settings: d });
  },
);
setR.put(
  "/payment-instructions",
  role("admin"),
  stepUp,
  v(
    z
      .object({
        bank: z
          .object({
            enabled: z.boolean().default(true),
            bankName: z.string().max(80).optional(),
            accountName: z.string().max(80).optional(),
            accountNumber: z.string().max(60).optional(),
            routingSwift: z.string().max(60).optional(),
          })
          .optional(),
        applePay: z
          .object({
            enabled: z.boolean().default(true),
            identifier: z.string().max(80).optional(),
          })
          .optional(),
        payoneer: z
          .object({
            enabled: z.boolean().default(true),
            email: z.string().max(120).optional(),
          })
          .optional(),
        paypal: z
          .object({
            enabled: z.boolean().default(true),
            emailOrLink: z.string().max(200).optional(),
          })
          .optional(),
        other: z
          .object({
            enabled: z.boolean().default(false),
            note: z.string().max(300).optional(),
          })
          .optional(),
      })
      .strict(),
  ),
  async (q, s) => {
    const cur = await getSet();
    const curPi = cur.paymentInstructions?.toObject
      ? cur.paymentInstructions.toObject()
      : cur.paymentInstructions || {};
    const updatedPi = { ...curPi };
    for (const k of ["bank", "applePay", "payoneer", "paypal", "other"]) {
      if (q.body[k]) updatedPi[k] = { ...(curPi[k] || {}), ...q.body[k] };
    }
    const d = await Settings.findOneAndUpdate(
      { key: "main" },
      { $set: { paymentInstructions: updatedPi } },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    await audit(q, "company_settings_changed", "payment_instructions", {
      methods: Object.keys(q.body),
    });
    s.json({ settings: d });
  },
);
setR.put(
  "/logo",
  role("admin"),
  stepUp,
  express.json({ limit: "500kb" }),
  v(z.object({ logo: z.string().min(10) }).strict()),
  async (q, s) => {
    try {
      const match = q.body.logo.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      const b64 = match ? match[2] : q.body.logo;
      const buf = Buffer.from(b64, "base64");
      if (buf.length > 350000)
        return s.status(400).json({ error: "Logo exceeds 300 KB limit" });
      const isPng =
        buf.length >= 8 &&
        buf
          .subarray(0, 8)
          .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
      const isJpeg =
        buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
      if (!isPng && !isJpeg)
        return s
          .status(400)
          .json({ error: "Only PNG or JPEG images are allowed (no SVG)" });
      const dataUri = `data:image/${isPng ? "png" : "jpeg"};base64,${buf.toString("base64")}`;
      const d = await Settings.findOneAndUpdate(
        { key: "main" },
        { $set: { logoBase64: dataUri } },
        { new: true, upsert: true, setDefaultsOnInsert: true },
      );
      await audit(q, "company_settings_changed", "logo", {
        type: isPng ? "png" : "jpeg",
        sizeBytes: buf.length,
      });
      s.json({ ok: true, settings: d });
    } catch {
      s.status(400).json({ error: "Invalid image format" });
    }
  },
);
setR.delete("/logo", role("admin"), stepUp, async (q, s) => {
  const d = await Settings.findOneAndUpdate(
    { key: "main" },
    { $unset: { logoBase64: 1 } },
    { new: true },
  );
  await audit(q, "company_settings_changed", "logo_cleared");
  s.json({ ok: true, settings: d });
});
noR.get("/", async (q, s) =>
  s.json({
    notifications: await Notification.find({ user: q.user.id })
      .sort("-createdAt")
      .limit(30),
    unread: await Notification.countDocuments({ user: q.user.id, read: false }),
  }),
);
noR.post("/read-all", async (q, s) => {
  await Notification.updateMany(
    { user: q.user.id, read: false },
    { read: true },
  );
  s.json({ ok: true });
});