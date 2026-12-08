import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 't'.repeat(48);
process.env.MONGOMS_DOWNLOAD_DIR = path.resolve(
  import.meta.dirname,
  '../../node_modules/.cache/mongodb-memory-server'
);

const { app } = await import('../src/app.js');
const { cfg } = await import('../src/config.js');
const { User, Lead, Payment, Invoice, Attendance, AuditLog, Settings, CallLog, CopilotPendingAction, CopilotConversation } = await import('../src/models.js');
const { resolveAgent, resolveLead, executeTool, getDhakaToday } = await import('../src/services/copilotTools.js');
const { hash } = await import('../src/auth.js');

let mem, superAdmin, regularAdmin, agentUser, testLead;
const PW = 'Str0ngPassw0rd!';
const tok = r => /csrf_token=([^;]+)/.exec(r.headers['set-cookie'].join(';'))[1];

async function login(u, p = PW) {
  const a = request.agent(app);
  const t0 = tok(await a.get('/api/v1/auth/csrf'));
  const l = await a
    .post('/api/v1/auth/login')
    .set('X-CSRF-Token', t0)
    .send({ username: u, password: p });
  return { a, l, t: l.status === 200 ? tok(l) : t0 };
}

before(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('test-copilot'));
  await Attendance.syncIndexes();
  await Invoice.syncIndexes();
  const h = await hash(PW);

  await User.create([
    { name: 'Super Admin', username: 'super1', role: 'superadmin', isSuperAdmin: true, passwordHash: h, mustChangePassword: false },
    { name: 'Regular Admin', username: 'regadmin', role: 'admin', isSuperAdmin: false, passwordHash: h, mustChangePassword: false },
    { name: 'Agent', username: 'agent1', role: 'agent', passwordHash: h, mustChangePassword: false }
  ]);

  superAdmin = await User.findOne({ username: 'super1' });
  regularAdmin = await User.findOne({ username: 'regadmin' });
  agentUser = await User.findOne({ username: 'agent1' });

  testLead = await Lead.create({
    agent: agentUser.id,
    createdBy: superAdmin.id,
    company: 'Apex Global Technologies',
    contact: 'John Apex',
    jobTitle: 'VP Technology',
    phone: '+14165559988',
    email: 'john@apexglobal.com',
    address: '77 Bay Street, Toronto',
    meetingDate: '2026-10-15',
    meetingTime: '11:00',
    status: 'passed',
    feeCents: 1000000, // CA$10,000.00
    paidCents: 400000,  // CA$4,000.00
    payStatus: 'partial',
    currency: 'CAD'
  });

  await Payment.create({
    lead: testLead.id,
    amountCents: 400000,
    date: '2026-10-18',
    method: 'Bank transfer',
    reference: 'TXN-APEX-01',
    recordedBy: superAdmin.id
  });
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

test('unauthenticated request to copilot endpoints is rejected with 401', async () => {
  const res = await request(app).get('/api/v1/copilot/status');
  assert.equal(res.status, 401);
});

test('agent role is forbidden from copilot endpoints (403)', async () => {
  const { a, t } = await login('agent1');
  const resStatus = await a.get('/api/v1/copilot/status');
  assert.equal(resStatus.status, 403);
  assert.equal(resStatus.body.code, 'SUPERADMIN_REQUIRED');

  const resChat = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({ message: 'Hello' });
  assert.equal(resChat.status, 403);
});

test('regular admin (non-superadmin) is forbidden from copilot endpoints (403)', async () => {
  const { a, t } = await login('regadmin');
  const resStatus = await a.get('/api/v1/copilot/status');
  assert.equal(resStatus.status, 403);
  assert.equal(resStatus.body.code, 'SUPERADMIN_REQUIRED');

  const resHistory = await a.get('/api/v1/copilot/history');
  assert.equal(resHistory.status, 403);
});

test('super admin can access copilot status and history', async () => {
  const { a } = await login('super1');
  const resStatus = await a.get('/api/v1/copilot/status');
  assert.equal(resStatus.status, 200);
  assert.equal(resStatus.body.ok, true);
  assert.equal(resStatus.body.user.isSuperAdmin, true);

  const resHistory = await a.get('/api/v1/copilot/history');
  assert.equal(resHistory.status, 200);
  assert.ok(Array.isArray(resHistory.body.conversation.messages));
});

test('copilot answers payment query with verified server calculations', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({
    message: 'Apex Global koto payment koreche?'
  });

  assert.equal(res.status, 200);
  assert.ok(res.body.content.length > 0);
  assert.match(res.body.content, /Apex Global/i);
  assert.match(res.body.content, /10,000|4,000|6,000/);
});

test('copilot answers dashboard summary queries with real metrics', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({
    message: 'Give me a summary of our dashboard leads'
  });

  assert.equal(res.status, 200);
  assert.match(res.body.content, /Passed/i);
  assert.match(res.body.content, /Total Leads/i);
});

let pendingActionId;
test('drafting a new lead returns a confirmation card requiring super admin approval', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({
    message: 'Create a lead for Zenith Solutions with budget 5000 and contact person Sarah'
  });

  assert.equal(res.status, 200);
  assert.ok(res.body.action, 'Should include pendingAction payload');
  assert.equal(res.body.action.type, 'create_lead');
  assert.match(res.body.action.summary, /Zenith Solutions/i);
  pendingActionId = res.body.action.actionId;
  assert.ok(pendingActionId);

  // Verify lead does NOT exist yet in MongoDB before confirmation
  const existsBefore = await Lead.exists({ company: 'Zenith Solutions' });
  assert.equal(Boolean(existsBefore), false, 'Lead must not be inserted into DB before confirmation');
});

test('confirming pending action creates real lead in MongoDB', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/confirm-action').set('X-CSRF-Token', t).send({
    actionId: pendingActionId
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.ok, true);

  // Verify lead now exists in MongoDB
  const createdLead = await Lead.findOne({ company: 'Zenith Solutions' }).select('+feeCents');
  assert.ok(createdLead);
  assert.equal(createdLead.company, 'Zenith Solutions');
  assert.equal(createdLead.feeCents, 500000);
});

test('replaying a confirmed action is rejected', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/confirm-action').set('X-CSRF-Token', t).send({
    actionId: pendingActionId
  });

  assert.equal(res.status, 400);
  assert.match(res.body.error, /already been confirmed/i);
});

test('cancelling a pending action works properly', async () => {
  const { a, t } = await login('super1');
  const draftRes = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({
    message: 'Create a lead for Beta Corp'
  });
  const actId = draftRes.body.action.actionId;

  const cancelRes = await a.post('/api/v1/copilot/cancel-action').set('X-CSRF-Token', t).send({
    actionId: actId
  });
  assert.equal(cancelRes.status, 200);

  // Trying to confirm cancelled action fails
  const confRes = await a.post('/api/v1/copilot/confirm-action').set('X-CSRF-Token', t).send({
    actionId: actId
  });
  assert.equal(confRes.status, 400);
  assert.match(confRes.body.error, /already been cancelled/i);
});

test('revoking super admin privilege immediately revokes copilot access', async () => {
  const { a, t } = await login('super1');
  // Demote super1
  await User.updateOne({ _id: superAdmin.id }, { $set: { role: 'admin', isSuperAdmin: false } });

  const res = await a.get('/api/v1/copilot/status');
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'SUPERADMIN_REQUIRED');

  // Restore super1
  await User.updateOne({ _id: superAdmin.id }, { $set: { role: 'superadmin', isSuperAdmin: true } });
});

test('asking "I want to add a client" asks for company and contact details', async () => {
  const { a, t } = await login('super1');
  const res = await a.post('/api/v1/copilot/chat').set('X-CSRF-Token', t).send({
    message: 'I want to add a client'
  });

  assert.equal(res.status, 200);
  assert.ok(res.body.content.length > 0);
  assert.match(res.body.content, /company name|contact person|budget/i);
});

test('copilot status endpoint reports OpenRouter provider and Mistral model', async () => {
  const { a } = await login('super1');
  const res = await a.get('/api/v1/copilot/status');
  assert.equal(res.status, 200);
  assert.equal(res.body.provider, 'openrouter');
  assert.equal(res.body.model, 'mistralai/ministral-3b-2512');
  assert.equal(res.body.voiceServerConfigured, true);
  assert.equal(res.body.voiceApiKeyConfigured, true);
});

test('status and voice-health endpoints report safe diagnostics without leaking secret keys', async () => {
  const { a } = await login('super1');
  const resStatus = await a.get('/api/v1/copilot/status');
  assert.equal(resStatus.status, 200);
  assert.equal(typeof resStatus.body.voiceApiKeyConfigured, 'boolean');
  assert.equal(resStatus.body.voiceApiKeyConfigured, true);
  // Ensure the raw secret key string is NEVER present in the response
  if (cfg.SPEECH_API_KEY) {
    const statusStr = JSON.stringify(resStatus.body);
    assert.equal(statusStr.includes(cfg.SPEECH_API_KEY), false);
  }

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/health')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ status: 'healthy', version: '1.0.0' })
        };
      }
      return origFetch(url, opts);
    };

    const resHealth = await a.get('/api/v1/copilot/voice-health');
    assert.equal(resHealth.status, 200);
    assert.equal(resHealth.body.ok, true);
    assert.equal(resHealth.body.diagnostics.apiKeyConfigured, true);
    if (cfg.SPEECH_API_KEY) {
      const healthStr = JSON.stringify(resHealth.body);
      assert.equal(healthStr.includes(cfg.SPEECH_API_KEY), false);
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('voice-transcribe rejects empty or too-short audio', async () => {
  const { a, t } = await login('super1');
  const resEmpty = await a
    .post('/api/v1/copilot/voice-transcribe')
    .set('X-CSRF-Token', t)
    .set('Content-Type', 'audio/webm')
    .send(Buffer.alloc(0));
  assert.equal(resEmpty.status, 400);

  const resShort = await a
    .post('/api/v1/copilot/voice-transcribe')
    .set('X-CSRF-Token', t)
    .set('Content-Type', 'audio/webm')
    .send(Buffer.from('short audio'));
  assert.equal(resShort.status, 400);
});

test('voice-transcribe returns 503 SPEECH_TUNNEL_DISCONNECTED when SSH tunnel is not running', async () => {
  const { a, t } = await login('super1');
  const origUrl = cfg.SPEECH_SERVER_URL;
  try {
    cfg.SPEECH_SERVER_URL = 'http://127.0.0.1:18099';
    const dummyAudio = Buffer.alloc(500, 1);
    const res = await a
      .post('/api/v1/copilot/voice-transcribe')
      .set('X-CSRF-Token', t)
      .set('Content-Type', 'audio/webm')
      .send(dummyAudio);

    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'SPEECH_TUNNEL_DISCONNECTED');
    assert.match(res.body.error, /start_tunnel\.ps1/i);
  } finally {
    cfg.SPEECH_SERVER_URL = origUrl;
  }
});

test('voice-transcribe passes X-API-Key and succeeds when Whisper returns 200', async () => {
  const { a, t } = await login('super1');
  const origFetch = globalThis.fetch;
  let receivedApiKey = null;
  try {
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/transcribe')) {
        receivedApiKey = opts.headers?.['X-API-Key'];
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            text: 'FROZEX পেমেন্ট স্ট্যাটাস দেখাও',
            raw_text: 'FROZEX পেমেন্ট স্ট্যাটাস দেখাও',
            language: 'bn',
            duration: 3.4,
            processing_time: 1.15
          })
        };
      }
      return origFetch(url, opts);
    };

    const dummyAudio = Buffer.alloc(1024, 0x55);
    const res = await a
      .post('/api/v1/copilot/voice-transcribe?language=bn')
      .set('X-CSRF-Token', t)
      .set('Content-Type', 'audio/webm')
      .send(dummyAudio);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.text, 'FROZEX পেমেন্ট স্ট্যাটাস দেখাও');
    assert.equal(res.body.language, 'bn');
    assert.equal(res.body.duration, 3.4);
    assert.ok(receivedApiKey, 'X-API-Key must be included in request headers');
    if (cfg.SPEECH_API_KEY) {
      assert.equal(receivedApiKey, cfg.SPEECH_API_KEY.trim());
    }
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('voice-transcribe handles upstream 401 and returns 502 SPEECH_AUTH_FAILED', async () => {
  const { a, t } = await login('super1');
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/transcribe')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({
            detail: 'Missing or invalid X-API-Key header'
          })
        };
      }
      return origFetch(url, opts);
    };

    const dummyAudio = Buffer.alloc(1024, 0x55);
    const res = await a
      .post('/api/v1/copilot/voice-transcribe')
      .set('X-CSRF-Token', t)
      .set('Content-Type', 'audio/webm')
      .send(dummyAudio);

    assert.equal(res.status, 502);
    assert.equal(res.body.code, 'SPEECH_AUTH_FAILED');
    assert.match(res.body.error, /authentication failed/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('voice-transcribe propagates upstream 400 when Whisper rejects invalid audio', async () => {
  const { a, t } = await login('super1');
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url, opts) => {
      if (typeof url === 'string' && url.includes('/transcribe')) {
        return {
          ok: false,
          status: 400,
          json: async () => ({
            error: 'Unsupported audio format. Expected WebM, WAV, MP3, or OGG.'
          })
        };
      }
      return origFetch(url, opts);
    };

    const dummyAudio = Buffer.alloc(512, 0xaa);
    const res = await a
      .post('/api/v1/copilot/voice-transcribe')
      .set('X-CSRF-Token', t)
      .set('Content-Type', 'audio/webm')
      .send(dummyAudio);

    assert.equal(res.status, 400);
    assert.match(res.body.error, /unsupported audio format/i);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('requireDb returns HTTP 503 DATABASE_UNAVAILABLE when database is disconnected', async () => {
  const origState = mongoose.connection._readyState;
  mongoose.connection._readyState = 0;
  try {
    const res = await request(app).get('/api/v1/health');
    assert.equal(res.status, 503);
    assert.equal(res.body.ok, false);
    assert.equal(res.body.db.connected, false);

    const resApi = await request(app).get('/api/v1/copilot/status');
    assert.equal(resApi.status, 503);
    assert.equal(resApi.body.code, 'DATABASE_UNAVAILABLE');
  } finally {
    mongoose.connection._readyState = origState;
  }
});

test('getPendingInvoices executes without CastError for all status variants', async () => {
  await Invoice.create({
    number: 'INV-2026-0088',
    lead: testLead.id,
    type: 'request',
    status: 'requested',
    currency: 'CAD',
    amountDueCents: 50000,
    totalFeeCents: 1000000,
    dueDate: '2026-10-31',
    createdBy: superAdmin.id,
    approvedBy: superAdmin.id
  });

  // Default query (requested and partial)
  const defRes = await executeTool('getPendingInvoices', {});
  assert.ok(defRes.count >= 1);
  assert.ok(Array.isArray(defRes.invoices));

  // Explicit 'all'
  const allRes = await executeTool('getPendingInvoices', { status: 'all' });
  assert.ok(allRes.count >= 1);

  // Explicit 'open'
  const openRes = await executeTool('getPendingInvoices', { status: 'open' });
  assert.ok(openRes.count >= 1);

  // Explicit 'paid'
  const paidRes = await executeTool('getPendingInvoices', { status: 'paid' });
  assert.equal(paidRes.count, 0);

  // Search by company
  const compRes = await executeTool('getPendingInvoices', { company: 'Apex Global Technologies' });
  assert.ok(compRes.count >= 1);
  assert.equal(compRes.invoices[0].company, 'Apex Global Technologies');
});

test('resolveAgent resolves James by username @shajed123456, display name james, and ID', async () => {
  const h = await hash(PW);
  const james = await User.create({
    name: 'james',
    username: 'shajed123456',
    role: 'agent',
    passwordHash: h,
    monthlyTarget: 30
  });

  const byUsername = await resolveAgent('shajed123456');
  assert.equal(byUsername.resolved, true);
  assert.equal(String(byUsername.agent._id), String(james._id));

  const byAtUsername = await resolveAgent('@shajed123456');
  assert.equal(byAtUsername.resolved, true);
  assert.equal(String(byAtUsername.agent._id), String(james._id));

  const byName = await resolveAgent('james');
  assert.equal(byName.resolved, true);
  assert.equal(String(byName.agent._id), String(james._id));

  const byId = await resolveAgent(String(james._id));
  assert.equal(byId.resolved, true);
  assert.equal(String(byId.agent._id), String(james._id));

  const notFound = await resolveAgent('nonexistent_agent_999');
  assert.equal(notFound.resolved, false);
  assert.equal(notFound.notFound, true);
});

test('resolveAgent and resolveLead safely handle ambiguous queries with candidate suggestions', async () => {
  const h = await hash(PW);
  const james2 = await User.create({
    name: 'james',
    username: 'jwilson',
    role: 'agent',
    passwordHash: h
  });

  try {
    const ambig = await resolveAgent('james');
    assert.equal(ambig.resolved, false);
    assert.equal(ambig.ambiguous, true);
    assert.ok(ambig.candidates.length >= 2);
    assert.ok(ambig.candidates.some(c => c.username === '@shajed123456'));
    assert.ok(ambig.candidates.some(c => c.username === '@jwilson'));
  } finally {
    await User.findByIdAndDelete(james2._id);
  }
});

test('Attendance check, draft, confirmation, and DB persistence', async () => {
  const james = await User.findOne({ username: 'shajed123456' });
  assert.ok(james);

  // Check initial attendance
  const initial = await executeTool('getAgentAttendance', { agent: 'james' });
  assert.equal(initial.found, false);
  assert.equal(initial.status, 'Not Marked');

  // Draft attendance
  const draft = await executeTool('draftMarkAttendance', {
    agent: 'james',
    status: 'Present'
  }, { user: superAdmin });

  assert.equal(draft.actionRequired, 'confirmation');
  assert.equal(draft.pendingAction.type, 'mark_attendance');
  assert.match(draft.pendingAction.summary, /james/i);

  // Confirm via endpoint
  const { a, t } = await login('super1');
  const resConfirm = await a
    .post('/api/v1/copilot/confirm-action')
    .set('X-CSRF-Token', t)
    .send({ actionId: draft.pendingAction.actionId });

  assert.equal(resConfirm.status, 200);
  assert.equal(resConfirm.body.ok, true);
  assert.equal(resConfirm.body.record.status, 'P');

  // Verify in MongoDB
  const saved = await Attendance.findOne({ agent: james._id, date: getDhakaToday() });
  assert.ok(saved);
  assert.equal(saved.status, 'P');
  assert.equal(String(saved.markedBy), String(superAdmin._id));

  // Verify in AuditLog
  const auditEntry = await AuditLog.findOne({ action: 'attendance_marked', target: String(james._id) });
  assert.ok(auditEntry);
  assert.equal(auditEntry.meta.status, 'P');
});

test('Duplicate attendance protection: compound unique index and upsert updating', async () => {
  const james = await User.findOne({ username: 'shajed123456' });
  const today = getDhakaToday();

  // Direct duplicate creation should be rejected by index
  await assert.rejects(
    async () => {
      await Attendance.create({ agent: james._id, date: today, status: 'A' });
    },
    /E11000/
  );

  // Drafting and confirming an update cleanly modifies the existing day
  const draft = await executeTool('draftMarkAttendance', {
    agent: 'shajed123456',
    status: 'Late'
  }, { user: superAdmin });

  const { a, t } = await login('super1');
  const resConfirm = await a
    .post('/api/v1/copilot/confirm-action')
    .set('X-CSRF-Token', t)
    .send({ actionId: draft.pendingAction.actionId });

  assert.equal(resConfirm.status, 200);
  assert.equal(resConfirm.body.record.status, 'L');

  // Verify DB record count is still 1 and status is now 'L'
  const count = await Attendance.countDocuments({ agent: james._id, date: today });
  assert.equal(count, 1);
  const updated = await Attendance.findOne({ agent: james._id, date: today });
  assert.equal(updated.status, 'L');
});

test('Invoice and payment workflow with Jacob Roofing client', async () => {
  const james = await User.findOne({ username: 'shajed123456' });

  // Create Jacob Roofing client
  const jacobLead = await Lead.create({
    agent: james._id,
    createdBy: superAdmin._id,
    company: 'Jacob Roofing',
    contact: 'Jacob Miller',
    jobTitle: 'Owner',
    phone: '+14165551234',
    email: 'jacob@jacobroofing.com',
    address: '123 Roof Ave, Toronto',
    meetingDate: '2026-10-20',
    meetingTime: '10:00',
    status: 'passed',
    feeCents: 500000, // $5,000
    paidCents: 0,
    payStatus: 'unpaid',
    currency: 'CAD'
  });

  const { a, t } = await login('super1');

  // 1. Draft invoice
  const invDraft = await executeTool('draftCreateInvoice', {
    company: 'Jacob Roofing',
    amountDueCents: 200000,
    dueDate: '2026-11-05'
  }, { user: superAdmin });

  assert.equal(invDraft.actionRequired, 'confirmation');
  assert.equal(invDraft.pendingAction.type, 'create_invoice');

  // 2. Confirm invoice
  const resInv = await a
    .post('/api/v1/copilot/confirm-action')
    .set('X-CSRF-Token', t)
    .send({ actionId: invDraft.pendingAction.actionId });

  assert.equal(resInv.status, 200);
  assert.ok(resInv.body.record.invoiceId);
  const invoiceId = resInv.body.record.invoiceId;

  // Verify single open invoice rule
  const dupInv = await executeTool('draftCreateInvoice', {
    company: 'Jacob Roofing',
    amountDueCents: 100000
  }, { user: superAdmin });
  assert.match(dupInv.error, /open invoice already exists/i);

  // 3. Draft payment
  const payDraft = await executeTool('draftRecordPayment', {
    company: 'Jacob Roofing',
    amountCents: 200000,
    method: 'Bank transfer'
  }, { user: superAdmin });

  assert.equal(payDraft.actionRequired, 'confirmation');
  assert.equal(payDraft.pendingAction.type, 'record_payment');
  assert.equal(payDraft.pendingAction.details.linkedInvoice, 'Yes');

  // 4. Confirm payment
  const resPay = await a
    .post('/api/v1/copilot/confirm-action')
    .set('X-CSRF-Token', t)
    .send({ actionId: payDraft.pendingAction.actionId });

  assert.equal(resPay.status, 200);
  assert.equal(resPay.body.record.paidCents, 200000);
  assert.equal(resPay.body.record.payStatus, 'partial');

  // Verify lead recalculation in DB
  const refreshedLead = await Lead.findById(jacobLead._id).select('+feeCents +paidCents +payStatus');
  assert.equal(refreshedLead.paidCents, 200000);
  assert.equal(refreshedLead.payStatus, 'partial');

  // Verify invoice in DB is updated to 'paid'
  const refreshedInv = await Invoice.findById(invoiceId);
  assert.equal(refreshedInv.status, 'paid');
  assert.equal(refreshedInv.paidCents, 200000);
});

test('End-to-end Copilot Chat handles attendance commands through tool pipeline', async () => {
  const { a, t } = await login('super1');

  // Query attendance
  const resQuery = await a
    .post('/api/v1/copilot/chat')
    .set('X-CSRF-Token', t)
    .send({ message: "Give today's attendance for James" });

  assert.equal(resQuery.status, 200);
  assert.match(resQuery.body.content, /James/i);

  // Mark attendance
  const resMark = await a
    .post('/api/v1/copilot/chat')
    .set('X-CSRF-Token', t)
    .send({ message: 'Mark James present for today' });

  assert.equal(resMark.status, 200);
  assert.ok(resMark.body.action);
  assert.equal(resMark.body.action.type, 'mark_attendance');
  assert.match(resMark.body.action.summary, /james/i);
});
