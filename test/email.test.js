import test from 'node:test';
import assert from 'node:assert/strict';
import { emailConfig, createMailer, requestEmails } from '../mailer.js';
import { withApp, LISA } from './helpers.js';

const quiet = { info() {}, warn() {} };
const later = () => new Promise(r => setTimeout(r, 20));
function recorder(config, { fail = false } = {}) {
  const sent = [];
  return { sent, mailer: { config, async send(msg) { if (fail) throw new Error('provider down'); sent.push(msg); return { sent: true }; } } };
}
const chef = { name: 'Lisa', email: 'lisa@example.com' };

test('with a test inbox, every email goes there and nothing reaches the customer', async () => {
  const { sent, mailer } = recorder(emailConfig({ EMAIL_TEST_INBOX: 'charlie@example.com', SITE_URL: 'https://dnd.example/' }));
  await withApp({ mailer }, async app => {
    const res = await app.request({ dietaryNotes: 'Shellfish allergy' });
    assert.equal(res.status, 201);
    const { id } = await res.json();
    await later();
    assert.equal(sent.length, 2);
    assert.ok(sent.every(m => m.to === 'charlie@example.com'));
    const [alert, copy] = sent;
    assert.match(alert.subject, /^New dinner request: Ana Ruiz, .+ \(dietary notes\)$/);
    assert.equal(alert.replyTo, 'ana@example.com');
    assert.match(alert.text, /Shellfish allergy/);
    assert.match(alert.text, /Amalfi Coast/);
    assert.match(alert.text, /https:\/\/dnd\.example\/admin\.html/);
    assert.match(alert.text, new RegExp(id));
    assert.equal(copy.subject, '[Test copy for ana@example.com] Your Amalfi Coast dinner request');
    assert.match(copy.text, /Thanks, Ana\./);
    assert.match(copy.text, /Lisa is checking the calendar for .+ Once it is confirmed, you will get your grocery list, timed to arrive /);
    assert.match(copy.text, /Nothing is charged or booked yet/);
    assert.match(copy.text, /Estimated total: \$\d+–\$\d+, groceries included/);
    assert.doesNotMatch(copy.text, /Shellfish|480-555|talk through/);
  });
});

test('without a test inbox, alerts go to the chef and customer emails follow the setting', () => {
  const saved = { id: 'abc', name: 'Ana Ruiz', email: 'ana@example.com', phone: '1', event_date: '2027-02-14', guest_count: 2, menu_name: 'Signature dinner', occasion: '', postal_code: '85201', dietary_notes: '', kitchen_notes: '', message: '' };
  const on = requestEmails(saved, emailConfig({ CUSTOMER_EMAILS: 'on' }), chef);
  assert.deepEqual(on.map(m => m.to), ['lisa@example.com', 'ana@example.com']);
  assert.equal(on[1].replyTo, 'lisa@example.com');
  assert.equal(on[0].subject, 'New dinner request: Ana Ruiz, Sun, Feb 14');
  assert.deepEqual(requestEmails(saved, emailConfig({ CUSTOMER_EMAILS: 'off' }), chef).map(m => m.to), ['lisa@example.com']);
  assert.deepEqual(requestEmails(saved, emailConfig({}), chef).map(m => m.to), ['lisa@example.com', 'lisa@example.com'], 'default test mode copies the chef');
  const safe = requestEmails(saved, emailConfig({ CUSTOMER_EMAILS: 'on', EMAIL_TEST_INBOX: 'charlie@example.com' }), chef);
  assert.deepEqual(safe.map(m => m.to), ['charlie@example.com', 'charlie@example.com'], 'a test inbox always wins');
  assert.equal(emailConfig({ OWNER_EMAIL: 'old@example.com' }).testInbox, 'old@example.com');
});

test('customer text cannot inject HTML into the email', async () => {
  const { sent, mailer } = recorder(emailConfig({ EMAIL_TEST_INBOX: 'charlie@example.com' }));
  await withApp({ mailer }, async app => {
    assert.equal((await app.request({ name: '<b>Eve</b>', message: '<script>alert(1)</script><a href="x">' })).status, 201);
    await later();
    for (const m of sent) {
      assert.doesNotMatch(m.html, /<script|<b>Eve|<a href="x"/);
      assert.match(m.html, /&lt;b&gt;Eve&lt;\/b&gt;/);
    }
  });
});

test('a failed email does not stop the request from being saved', async () => {
  const { mailer } = recorder(emailConfig({}), { fail: true });
  const original = console.error; const errors = []; console.error = m => errors.push(m);
  try {
    await withApp({ mailer }, async app => {
      assert.equal((await app.request()).status, 201);
      await later();
      assert.equal((await (await app.desk('requests')).json()).requests.length, 1);
    });
  } finally { console.error = original; }
  assert.ok(errors.some(e => /Could not send .* provider down/.test(e)));
});

test('log mode prints instead of sending, and missing settings are reported', async () => {
  const lines = [];
  const log = { info: m => lines.push(m), warn: m => lines.push(m) };
  const mailer = createMailer(emailConfig({ EMAIL_TRANSPORT: 'resend' }), { log });
  assert.ok(lines.some(l => /EMAIL_API_KEY is required/.test(l)));
  assert.ok(lines.some(l => /EMAIL_FROM is required/.test(l)));
  assert.deepEqual(await mailer.send({ to: 'lisa@example.com', subject: 'Hi', text: 'Body' }), { logged: true });
  assert.ok(lines.some(l => /Not sent \(log mode\)\. To: lisa@example\.com/.test(l)));
  assert.match(emailConfig({ EMAIL_TRANSPORT: 'pigeon' }).problems[0], /not supported/);
  createMailer(emailConfig({}), { log: quiet });
});
