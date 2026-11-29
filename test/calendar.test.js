import test from 'node:test';
import assert from 'node:assert/strict';
import { withApp, LISA } from './helpers.js';

const block = (app, b) => app.desk('blocks', { method: 'POST', body: JSON.stringify(b) });
const availability = async app => (await app.pub('availability')).json();

test('blocked dates are hidden from customers and refused', async () => {
  await withApp(async app => {
    const res = await block(app, { startDate: '2026-12-10', endDate: '2026-12-12', note: 'Family trip' });
    assert.equal(res.status, 201);
    const { block: b } = await res.json();
    const avail = await availability(app);
    assert.equal(avail.earliest, '2026-12-04');
    assert.deepEqual(avail.unavailable, ['2026-12-10', '2026-12-11', '2026-12-12']);
    assert.ok(!JSON.stringify(avail).includes('Family trip'), 'block notes stay private');
    const refused = await app.request({ eventDate: '2026-12-11' });
    assert.equal(refused.status, 409);
    assert.match((await refused.json()).error, /Lisa is not available on that date\. Choose another date\./);
    assert.equal((await app.desk(`blocks/${b.id}`, { method: 'DELETE' })).status, 200);
    assert.deepEqual((await availability(app)).unavailable, []);
    assert.equal((await app.request({ eventDate: '2026-12-11' })).status, 201);
  });
});

test('a confirmed dinner takes the date; others cannot double-book it', async () => {
  await withApp(async app => {
    const a = (await (await app.request()).json()).id;
    const b = (await (await app.request({ name: 'Ben Cole', email: 'ben@example.com' })).json()).id;
    assert.deepEqual((await availability(app)).unavailable, [], 'unconfirmed requests do not hold a date');
    assert.equal((await app.patch(a, { status: 'confirmed', confirmedTime: '17:30' })).status, 200);
    assert.deepEqual((await availability(app)).unavailable, ['2026-12-12']);
    const clash = await app.patch(b, { status: 'confirmed' });
    assert.equal(clash.status, 409);
    assert.match((await clash.json()).error, /already booked/);
    assert.equal((await app.patch(a, { adminNotes: 'Bring extra lemons' })).status, 200, 'editing a confirmed dinner is fine');
    assert.equal((await app.request({ name: 'Cy', email: 'cy@example.com' })).status, 409);
    const over = await block(app, { startDate: '2026-12-12' });
    assert.equal(over.status, 409);
    assert.match((await over.json()).error, /Ana Ruiz on 2026-12-12/);
  });
});

test('chefs can take more than one dinner a day, up to the platform limit', async () => {
  await withApp({ chefs: [{ ...LISA, settings: { maxDinnersPerDay: 2 } }] }, async app => {
    const a = (await (await app.request()).json()).id;
    const b = (await (await app.request({ name: 'Ben Cole' })).json()).id;
    assert.equal((await app.patch(a, { status: 'confirmed' })).status, 200);
    assert.deepEqual((await availability(app)).unavailable, []);
    assert.equal((await app.patch(b, { status: 'confirmed' })).status, 200);
    assert.deepEqual((await availability(app)).unavailable, ['2026-12-12']);
  });
});

test('bad blocks get a clear reason', async () => {
  await withApp(async app => {
    assert.equal((await block(app, { startDate: '2026-12-10', endDate: '2026-12-01' })).status, 400);
    assert.equal((await block(app, { startDate: 'tomorrow' })).status, 400);
    assert.equal((await fetch(`${app.url}/api/desk/blocks`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"startDate":"2026-12-10"}' })).status, 401);
  });
});

test('the desk calendar shows blocks, dinners and grocery deliveries in range', async () => {
  await withApp(async app => {
    await block(app, { startDate: '2026-12-20', note: 'Off' });
    const id = (await (await app.request()).json()).id;
    const cal = await (await app.desk('calendar?from=2026-12-01&to=2026-12-31')).json();
    assert.equal(cal.blocks.length, 1);
    assert.equal(cal.requests[0].id, id);
    assert.equal(cal.requests[0].grocery_delivery_date, '2026-12-10');
    assert.equal(cal.requests[0].menu_name, 'Amalfi Coast');
    assert.equal(cal.earliest, '2026-12-04');
  });
});

test('each chef has a private calendar feed with grocery and dinner events', async () => {
  await withApp(async app => {
    const a = (await (await app.request({ dietaryNotes: 'No shellfish, please; thanks' })).json()).id;
    await app.request({ name: 'Ben Cole', eventDate: '2026-12-15' });
    await app.patch(a, { status: 'confirmed', confirmedTime: '17:30' });
    const { chef } = await (await fetch(`${app.url}/api/auth/me`, { headers: { cookie: app.cookie } })).json();
    assert.match(chef.feedUrl, /^https:\/\/dnd\.example\/calendar\/lisa\.ics\?key=[a-f0-9]{48}$/);
    const feedPath = chef.feedUrl.replace('https://dnd.example', app.url);
    assert.equal((await fetch(`${app.url}/calendar/lisa.ics`)).status, 404);
    assert.equal((await fetch(`${app.url}/calendar/lisa.ics?key=wrong`)).status, 404);
    const res = await fetch(feedPath);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/calendar/);
    const ics = await res.text();
    const unfolded = ics.replace(/\r\n /g, '');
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
