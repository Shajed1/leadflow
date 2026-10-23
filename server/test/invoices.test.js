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
const { User, Lead, Payment, Invoice, InvoiceCounter } = await import('../src/models.js');
const { hash } = await import('../src/auth.js');
const { nextInvoiceNumber } = await import('../src/invoices.js');

let mem, adminUser, agentUser, lead;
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
  await mongoose.connect(mem.getUri('test-inv'));
  const h = await hash(PW);

  await User.create([
    { name: 'Admin', username: 'admin1', role: 'admin', passwordHash: h, mustChangePassword: false },
    { name: 'Agent', username: 'agent1', role: 'agent', passwordHash: h, mustChangePassword: false }
  ]);

  adminUser = await User.findOne({ username: 'admin1' });
  agentUser = await User.findOne({ username: 'agent1' });

  lead = await Lead.create({
    agent: agentUser.id,
    createdBy: agentUser.id,
    company: 'Acme Global',
    contact: 'Alice',
    jobTitle: 'Director',
    phone: '+14165550199',
    email: 'alice@acme.com',
    address: '100 King St, Toronto',
    meetingDate: '2026-10-10',
    meetingTime: '10:00',
    status: 'passed',
    feeCents: 50000, // CA$500.00
    paidCents: 0,
    currency: 'CAD'
  });
});

after(async () => {
  await mongoose.disconnect();
  await mem.stop();
});

test('agent gets 403 on all invoice endpoints', async () => {
  const { a, t } = await login('agent1');
  assert.equal((await a.get('/api/v1/invoices')).status, 403);
  assert.equal(
    (await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
      leadId: lead.id,
      amountDueCents: 20000,
      dueDate: '2026-10-30'
    })).status,
    403
  );
  assert.equal(
    (await a.post('/api/v1/invoices/final').set('X-CSRF-Token', t).send({ leadId: lead.id })).status,
    403
  );
  assert.equal((await a.get(`/api/v1/leads/${lead.id}/invoices`)).status, 403);
});

test('sequential numbering is unique under parallel creation', async () => {
  const year = new Date().getFullYear();
  const nums = await Promise.all(Array.from({ length: 10 }, () => nextInvoiceNumber()));
  const set = new Set(nums);
  assert.equal(set.size, 10, 'All 10 generated invoice numbers must be unique');
  nums.forEach(n => {
    assert.match(n, new RegExp(`^INV-${year}-\\d{4}$`));
  });
});

test('amount > remaining is rejected', async () => {
  const { a, t } = await login('admin1');
  const res = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: lead.id,
    amountDueCents: 60000, // 60000 > 50000
    dueDate: '2026-10-30',
    requestedMethod: 'Bank transfer'
  });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /cannot exceed remaining balance/i);
});

test('client-supplied totals/status are rejected by strict validation', async () => {
  const { a, t } = await login('admin1');
  const res = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: lead.id,
    amountDueCents: 20000,
    dueDate: '2026-10-30',
    status: 'paid',
    paidCents: 20000,
    totalFeeCents: 1000
  });
  assert.equal(res.status, 400);
});

let openInvoice;
test('invoice request creates invoice and enforces single-open-invoice rule', async () => {
  const { a, t } = await login('admin1');
  const res = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: lead.id,
    amountDueCents: 20000,
    dueDate: '2026-10-30',
    requestedMethod: 'Bank transfer',
    notes: 'First installment of CA$200'
  });
  assert.equal(res.status, 201);
  openInvoice = res.body.invoice;
  assert.equal(openInvoice.status, 'requested');
  assert.equal(openInvoice.amountDueCents, 20000);
  assert.equal(openInvoice.paidCents, 0);

  // Attempt duplicate open invoice
  const dup = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: lead.id,
    amountDueCents: 10000,
    dueDate: '2026-10-30'
  });
  assert.equal(dup.status, 409);
  assert.match(dup.body.error, /already exists/i);
});

let recordedPayment;
test('recording payment updates linked invoice and recomputes status', async () => {
  const { a, t } = await login('admin1');
  const res = await a.post(`/api/v1/leads/${lead.id}/payments`).set('X-CSRF-Token', t).send({
    amountCents: 20000,
    date: '2026-10-23',
    method: 'Bank transfer',
    reference: 'TXN-00192',
    invoiceId: openInvoice._id
  });
  assert.equal(res.status, 201);
  recordedPayment = res.body.payment;

  const inv = await Invoice.findById(openInvoice._id);
  assert.equal(inv.paidCents, 20000);
  assert.equal(inv.status, 'paid');

  const updatedLead = await Lead.findById(lead.id).select('+paidCents +payStatus');
  assert.equal(updatedLead.paidCents, 20000);
  assert.equal(updatedLead.payStatus, 'partial');
});

test('voiding payment recomputes invoice back to requested and never leaves paid', async () => {
  const { a, t } = await login('admin1');
  const res = await a.post(`/api/v1/payments/${recordedPayment._id}/void`).set('X-CSRF-Token', t).send({
    reason: 'Client bounced check',
    confirmPassword: PW
  });
  assert.equal(res.status, 200);

  const inv = await Invoice.findById(openInvoice._id);
  assert.equal(inv.paidCents, 0);
  assert.equal(inv.status, 'requested');

  const updatedLead = await Lead.findById(lead.id).select('+paidCents +payStatus');
  assert.equal(updatedLead.paidCents, 0);
  assert.equal(updatedLead.payStatus, 'unpaid');
});

test('voiding invoice requires password confirmation (stepUp)', async () => {
  const { a, t } = await login('admin1');
  // Without password
  const failNoPw = await a.post(`/api/v1/invoices/${openInvoice._id}/void`).set('X-CSRF-Token', t).send({
    reason: 'Cancelled by client'
  });
  assert.equal(failNoPw.status, 403);

  // With wrong password
  const failWrongPw = await a.post(`/api/v1/invoices/${openInvoice._id}/void`).set('X-CSRF-Token', t).send({
    reason: 'Cancelled by client',
    confirmPassword: 'WrongPassword123!'
  });
  assert.equal(failWrongPw.status, 403);

  // With correct password
  const ok = await a.post(`/api/v1/invoices/${openInvoice._id}/void`).set('X-CSRF-Token', t).send({
    reason: 'Cancelled by client',
    confirmPassword: PW
  });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.invoice.status, 'void');
  assert.equal(ok.body.invoice.voided, true);
});

test('PDF response starts with %PDF and has correct application/pdf content-type', async () => {
  const { a, t } = await login('admin1');
  // Create fresh invoice
  const res = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: lead.id,
    amountDueCents: 25000,
    dueDate: '2026-10-31',
    requestedMethod: 'PayPal'
  });
  assert.equal(res.status, 201);
  const inv = res.body.invoice;

  const pdfRes = await a.get(`/api/v1/invoices/${inv._id}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers['content-type'], 'application/pdf');
  assert.match(pdfRes.headers['content-disposition'], /attachment;\s*filename="Invoice-INV-/i);
  assert.equal(pdfRes.body.subarray(0, 4).toString(), '%PDF');
});

test('generates final paid invoice when lead is fully paid', async () => {
  const { a, t } = await login('admin1');
  // Record payments to fully pay the 50000 cents
  await a.post(`/api/v1/leads/${lead.id}/payments`).set('X-CSRF-Token', t).send({
    amountCents: 50000,
    date: '2026-10-23',
    method: 'Bank transfer',
    reference: 'FULL-PAID-001',
    confirmOver: true
  });

  const finalRes = await a.post('/api/v1/invoices/final').set('X-CSRF-Token', t).send({
    leadId: lead.id
  });
  assert.equal(finalRes.status, 201);
  assert.equal(finalRes.body.invoice.type, 'final');
  assert.equal(finalRes.body.invoice.status, 'paid');
  assert.equal(finalRes.body.invoice.totalFeeCents, 50000);

  // Download PDF of final invoice
  const pdfRes = await a.get(`/api/v1/invoices/${finalRes.body.invoice._id}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers['content-type'], 'application/pdf');
  assert.equal(pdfRes.body.subarray(0, 4).toString(), '%PDF');
});

test('counts prior payments correctly on partial lead invoice and PDF', async () => {
  const { a, t } = await login('admin1');

  // Create a lead with fee CA$1,500.00 (150000 cents)
  const mkLead = await Lead.create({
    agent: agentUser.id,
    createdBy: agentUser.id,
    company: 'MK Electronics',
    contact: 'Mark',
    jobTitle: 'Manager',
    phone: '+14165550299',
    address: '456 Tech Ave',
    meetingDate: '2026-10-01',
    meetingTime: '14:00',
    status: 'passed',
    feeCents: 150000,
    paidCents: 0,
    currency: 'CAD'
  });

  // 1. First payment of CA$750 (75000 cents)
  const pay1Res = await a.post(`/api/v1/leads/${mkLead.id}/payments`).set('X-CSRF-Token', t).send({
    amountCents: 75000,
    date: '2026-10-08',
    method: 'Bank transfer',
    reference: 'MK-01'
  });
  assert.equal(pay1Res.status, 201);

  const leadAfterPay1 = await Lead.findById(mkLead.id).select('+feeCents +paidCents');
  assert.equal(leadAfterPay1.paidCents, 75000);

  // 2. Request invoice for CA$500 (50000 cents)
  const invRes = await a.post('/api/v1/invoices').set('X-CSRF-Token', t).send({
    leadId: mkLead.id,
    amountDueCents: 50000,
    dueDate: '2026-10-25',
    requestedMethod: 'PayPal',
    notes: 'Second installment'
  });
  assert.equal(invRes.status, 201);
  const mkInvoice = invRes.body.invoice;
  assert.equal(mkInvoice.alreadyPaidCents, 75000);
  assert.equal(mkInvoice.amountDueCents, 50000);
  assert.equal(mkInvoice.totalFeeCents, 150000);

  // 3. Record payment for this invoice: CA$500
  const pay2Res = await a.post(`/api/v1/leads/${mkLead.id}/payments`).set('X-CSRF-Token', t).send({
    amountCents: 50000,
    date: '2026-10-23',
    method: 'PayPal',
    reference: 'PAYPAL-99',
    invoiceId: mkInvoice._id
  });
  assert.equal(pay2Res.status, 201);

  // Verify lead total paid is 125000 and invoice is paid
  const leadAfterPay2 = await Lead.findById(mkLead.id).select('+feeCents +paidCents +payStatus');
  assert.equal(leadAfterPay2.paidCents, 125000);
  assert.equal(leadAfterPay2.payStatus, 'partial');

  const invAfterPay2 = await Invoice.findById(mkInvoice._id);
  assert.equal(invAfterPay2.status, 'paid');
  assert.equal(invAfterPay2.paidCents, 50000);
  assert.equal(invAfterPay2.alreadyPaidCents, 75000);

  // 4. Download PDF and ensure it renders properly
  const pdfRes = await a.get(`/api/v1/invoices/${mkInvoice._id}/pdf`);
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers['content-type'], 'application/pdf');
  assert.equal(pdfRes.body.subarray(0, 4).toString(), '%PDF');
});
