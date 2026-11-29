import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { emailConfig, createMailer, requestEmails } from '../mailer.js';

const quiet = { info() {}, warn() {} };
const later = () => new Promise(r => setTimeout(r, 20));

function recorder(config, { fail = false } = {}) {
  const sent = [];
  return { sent, mailer: { config, async send(msg) { if (fail) throw new Error('provider down'); sent.push(msg); return { sent: true }; } } };
}

async function withServer(mailer, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-email-'));
  const server = await createApp({ databasePath: join(dir, 'e.sqlite'), adminToken: 'test-secret-long-enough', mailer });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
}

const request = (overrides = {}) => ({
  name: 'Ana Ruiz', email: 'ana@example.com', phone: '480-555-0111',
  eventDate: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10),
  guestCount: 2, menuId: 'amalfi-coast', postalCode: '85201', dietaryNotes: 'Shellfish allergy', ...overrides
});
const post = (base, body) => fetch(`${base}/api/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('in test mode, the owner gets the alert and the customer copy; the customer gets nothing', async () => {
  const config = emailConfig({ OWNER_EMAIL: 'owner@example.com', SITE_URL: 'https://dnd.example/' });
  const { sent, mailer } = recorder(config);
  await withServer(mailer, async base => {
    const res = await post(base, request());
    assert.equal(res.status, 201);
    const { id } = await res.json();
    await later();
    assert.equal(sent.length, 2);
    assert.ok(sent.every(m => m.to === 'owner@example.com'));
    const [alert, copy] = sent;
    assert.match(alert.subject, /^New dinner request: Ana Ruiz, .+ \(dietary notes\)$/);
    assert.equal(alert.replyTo, 'ana@example.com');
    assert.match(alert.text, /Shellfish allergy/);
    assert.match(alert.text, /Amalfi Coast/);
    assert.match(alert.text, /https:\/\/dnd\.example\/admin\.html/);
    assert.match(alert.text, new RegExp(id));
    assert.equal(copy.subject, '[Test copy for ana@example.com] Your Amalfi Coast dinner request');
    assert.match(copy.text, /Thanks, Ana\./);
    assert.match(copy.text, /Lisa is checking her calendar for .+ Once she confirms, you will get your grocery list, timed to arrive /);
    assert.match(copy.text, /Nothing is charged or booked yet/);
    assert.match(copy.text, /Estimated total: \$\d+–\$\d+, groceries included/);
    assert.doesNotMatch(copy.text, /talk through/);
    assert.doesNotMatch(copy.text, /Shellfish|480-555/);
  });
});

test('customer emails can be turned on or off', () => {
  const saved = { id: 'abc', name: 'Ana Ruiz', email: 'ana@example.com', phone: '1', event_date: '2027-02-14', guest_count: 2, menu_name: 'Signature dinner', occasion: '', postal_code: '85201', dietary_notes: '', kitchen_notes: '', message: '' };
  const on = requestEmails(saved, emailConfig({ OWNER_EMAIL: 'owner@example.com', CUSTOMER_EMAILS: 'on' }));
  assert.deepEqual(on.map(m => m.to), ['owner@example.com', 'ana@example.com']);
  assert.equal(on[1].replyTo, 'owner@example.com');
  assert.equal(on[0].subject, 'New dinner request: Ana Ruiz, Sun, Feb 14');
  const off = requestEmails(saved, emailConfig({ OWNER_EMAIL: 'owner@example.com', CUSTOMER_EMAILS: 'off' }));
  assert.deepEqual(off.map(m => m.to), ['owner@example.com']);
  assert.deepEqual(requestEmails(saved, emailConfig({})), []);
});

test('customer text cannot inject HTML into the email', async () => {
  const { sent, mailer } = recorder(emailConfig({ OWNER_EMAIL: 'owner@example.com' }));
  await withServer(mailer, async base => {
    assert.equal((await post(base, request({ name: '<b>Eve</b>', message: '<script>alert(1)</script><a href="x">' }))).status, 201);
    await later();
    for (const m of sent) {
      assert.doesNotMatch(m.html, /<script|<b>Eve|<a href="x"/);
      assert.match(m.html, /&lt;b&gt;Eve&lt;\/b&gt;/);
    }
  });
});

test('a failed email does not stop the request from being saved', async () => {
  const { mailer } = recorder(emailConfig({ OWNER_EMAIL: 'owner@example.com' }), { fail: true });
  const original = console.error; const errors = []; console.error = m => errors.push(m);
  try {
    await withServer(mailer, async base => {
      const res = await post(base, request());
      assert.equal(res.status, 201);
      await later();
      const listed = await (await fetch(`${base}/api/admin/requests`, { headers: { Authorization: 'Bearer test-secret-long-enough' } })).json();
      assert.equal(listed.requests.length, 1);
    });
  } finally { console.error = original; }
  assert.ok(errors.some(e => /Could not send .* provider down/.test(e)));
});

test('log mode prints instead of sending, and missing settings are reported', async () => {
  const lines = [];
  const log = { info: m => lines.push(m), warn: m => lines.push(m) };
  const mailer = createMailer(emailConfig({ EMAIL_TRANSPORT: 'resend', OWNER_EMAIL: 'owner@example.com' }), { log });
  assert.ok(lines.some(l => /EMAIL_API_KEY is required/.test(l)));
  assert.ok(lines.some(l => /EMAIL_FROM is required/.test(l)));
  assert.deepEqual(await mailer.send({ to: 'owner@example.com', subject: 'Hi', text: 'Body' }), { logged: true });
  assert.ok(lines.some(l => /Not sent \(log mode\)\. To: owner@example\.com/.test(l)));
  const bad = emailConfig({ EMAIL_TRANSPORT: 'pigeon', OWNER_EMAIL: 'o@example.com' });
  assert.match(bad.problems[0], /not supported/);
  createMailer(emailConfig({}), { log: quiet });
});
