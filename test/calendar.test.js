import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { bookingSettings } from '../config/business.js';

const TODAY = '2026-11-29';
const TOKEN = 'test-secret-long-enough';
const auth = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };

async function withServer(fn, { env = {}, feedToken = 'feed-key-123' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-cal-'));
  const quiet = { config: { ownerEmail: '', customerEmails: 'off' }, async send() {} };
  const server = await createApp({ databasePath: join(dir, 'c.sqlite'), adminToken: TOKEN, mailer: quiet, settings: bookingSettings(env), today: () => TODAY, feedToken, siteUrl: 'https://dnd.example' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  const api = {
    request: (over = {}) => fetch(`${url}/api/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Ana Ruiz', email: 'ana@example.com', phone: '480-555-0111', eventDate: '2026-12-12', guestCount: 2, menuId: 'amalfi-coast', postalCode: '85201', dietaryNotes: 'No shellfish, please; thanks', ...over }) }),
    patch: (id, b) => fetch(`${url}/api/admin/requests/${id}`, { method: 'PATCH', headers: auth, body: JSON.stringify(b) }),
    block: b => fetch(`${url}/api/admin/blocks`, { method: 'POST', headers: auth, body: JSON.stringify(b) }),
    availability: async () => (await fetch(`${url}/api/availability`)).json()
  };
  try { await fn(url, api); }
  finally { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
}

test('blocked dates are hidden from customers and refused', async () => {
  await withServer(async (url, api) => {
    const res = await api.block({ startDate: '2026-12-10', endDate: '2026-12-12', note: 'Family trip' });
    assert.equal(res.status, 201);
    const { block } = await res.json();
    const avail = await api.availability();
    assert.equal(avail.earliest, '2026-12-04');
    assert.deepEqual(avail.unavailable, ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.ok(!JSON.stringify(avail).includes('Family trip'), 'block notes stay private');
    const refused = await api.request({ eventDate: '2026-12-11' });
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /Lisa is not available on that date\. Choose another date\./);
    assert.equal((await fetch(`${url}/api/admin/blocks/${block.id}`, { method: 'DELETE', headers: auth })).status, 200);
    assert.deepEqual((await api.availability()).unavailable, []);
    assert.equal((await api.request({ eventDate: '2026-12-11' })).status, 201);
  });
});

test('a confirmed dinner takes the date; others cannot double-book it', async () => {
  await withServer(async (url, api) => {
    const a = (await (await api.request()).json()).id;
    const b = (await (await api.request({ name: 'Ben Cole', email: 'ben@example.com' })).json()).id;
    assert.deepEqual((await api.availability()).unavailable, [], 'unconfirmed requests do not hold a date');
    assert.equal((await api.patch(a, { status: 'confirmed', confirmedTime: '17:30' })).status, 200);
    assert.deepEqual((await api.availability()).unavailable, ['2026-12-12']);
    const clash = await api.patch(b, { status: 'confirmed' });
    assert.equal(clash.status, 409);
    assert.match((await clash.json()).error, /already booked/);
    assert.equal((await api.patch(a, { adminNotes: 'Bring extra lemons' })).status, 200, 'editing a confirmed dinner is fine');
    assert.equal((await api.request({ name: 'Cy', email: 'cy@example.com' })).status, 409);
    const blockOver = await api.block({ startDate: '2026-12-12' });
    assert.equal(blockOver.status, 409);
    assert.match((await blockOver.json()).error, /Ana Ruiz on 2026-12-12/);
  });
});

test('owners can allow more than one dinner a day', async () => {
  await withServer(async (url, api) => {
    const a = (await (await api.request()).json()).id;
    const b = (await (await api.request({ name: 'Ben Cole' })).json()).id;
    assert.equal((await api.patch(a, { status: 'confirmed' })).status, 200);
    assert.equal((await api.patch(b, { status: 'confirmed' })).status, 200);
    assert.deepEqual((await api.availability()).unavailable, ['2026-12-12']);
  }, { env: { MAX_DINNERS_PER_DAY: '2' } });
});

test('bad blocks get a clear reason', async () => {
  await withServer(async (url, api) => {
    assert.equal((await api.block({ startDate: '2026-12-10', endDate: '2026-12-01' })).status, 400);
    assert.equal((await api.block({ startDate: 'tomorrow' })).status, 400);
    assert.equal((await fetch(`${url}/api/admin/blocks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"startDate":"2026-12-10"}' })).status, 401);
  });
});

test('the admin calendar shows blocks, dinners and grocery deliveries in range', async () => {
  await withServer(async (url, api) => {
    await api.block({ startDate: '2026-12-20', note: 'Off' });
    const id = (await (await api.request()).json()).id;
    const cal = await (await fetch(`${url}/api/admin/calendar?from=2026-12-01&to=2026-12-31`, { headers: auth })).json();
    assert.equal(cal.blocks.length, 1);
    assert.equal(cal.requests[0].id, id);
    assert.equal(cal.requests[0].grocery_delivery_date, '2026-12-10');
    assert.equal(cal.requests[0].menu_name, 'Amalfi Coast');
    assert.equal(cal.feedConfigured, true);
    assert.equal((await fetch(`${url}/api/admin/calendar?from=2026-12-01&to=2026-12-31`)).status, 401);
  });
});

test('the calendar feed lists grocery delivery and dinner for confirmed bookings only', async () => {
  await withServer(async (url, api) => {
    const a = (await (await api.request()).json()).id;
    await api.request({ name: 'Ben Cole', eventDate: '2026-12-15' });
    await api.patch(a, { status: 'confirmed', confirmedTime: '17:30' });
    assert.equal((await fetch(`${url}/calendar.ics`)).status, 404);
    assert.equal((await fetch(`${url}/calendar.ics?key=wrong`)).status, 404);
    const res = await fetch(`${url}/calendar.ics?key=feed-key-123`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/calendar/);
    const ics = await res.text();
    const unfolded = ics.replace(/\r\n /g, '');
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.trim().endsWith('END:VCALENDAR'));
    assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2);
    assert.match(unfolded, /DTSTART;VALUE=DATE:20261210\r\n/);
    assert.match(unfolded, /SUMMARY:Groceries arrive: Ana Ruiz \(Amalfi Coast for 2\)/);
    assert.match(unfolded, /DTSTART;TZID=America\/Phoenix:20261212T173000/);
    assert.match(unfolded, /DTEND;TZID=America\/Phoenix:20261212T210000/);
    assert.match(unfolded, /Dietary: No shellfish\\, please\\; thanks/);
    assert.ok(!unfolded.includes('Ben Cole'));
    assert.ok(ics.split('\r\n').every(line => Buffer.byteLength(line) <= 75), 'lines are folded');
  });
});

test('without a feed key the feed is off', async () => {
  await withServer(async url => {
    assert.equal((await fetch(`${url}/calendar.ics?key=`)).status, 404);
  }, { feedToken: '' });
});
