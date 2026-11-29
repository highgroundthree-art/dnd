import test from 'node:test';
import assert from 'node:assert/strict';
import { withApp, LISA, MARCO } from './helpers.js';
import { applyPlatformLimits, platform } from '../config/platform.js';
import { hashPassword, checkPassword } from '../chefs.js';

test('chefs only ever see and change their own requests and calendar', async () => {
  await withApp({ chefs: [LISA, MARCO] }, async app => {
    const lisaReq = (await (await app.request({ name: 'For Lisa' })).json()).id;
    const marcoReq = (await (await app.request({ name: 'For Marco' }, 'marco')).json()).id;
    const marcoDesk = app.deskAs(await app.signIn(MARCO));
    const lisaList = (await (await app.desk('requests')).json()).requests.map(r => r.name);
    const marcoList = (await (await marcoDesk('requests')).json()).requests.map(r => r.name);
    assert.deepEqual(lisaList, ['For Lisa']);
    assert.deepEqual(marcoList, ['For Marco']);
    assert.equal((await app.patch(lisaReq, { status: 'closed' }, marcoDesk)).status, 404, 'Marco cannot touch Lisa’s request');
    assert.equal((await app.patch(marcoReq, { status: 'confirmed' }, marcoDesk)).status, 200);
    // Marco's confirmed dinner doesn't take Lisa's date.
    assert.deepEqual((await (await app.pubFor('marco')('availability')).json()).unavailable, ['2026-12-12']);
    assert.deepEqual((await (await app.pub('availability')).json()).unavailable, []);
    const blk = await (await app.desk('blocks', { method: 'POST', body: JSON.stringify({ startDate: '2026-12-20' }) })).json();
    assert.equal((await marcoDesk(`blocks/${blk.block.id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await (await marcoDesk('calendar?from=2026-12-01&to=2026-12-31')).json()).blocks.length, 0);
  });
});

test('each chef has their own public page and catalog', async () => {
  await withApp({ chefs: [LISA, MARCO] }, async app => {
    const page = await fetch(`${app.url}/c/marco`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<form id="request-form"/);
    assert.equal((await fetch(`${app.url}/c/nobody`)).status, 404);
    assert.equal((await app.pubFor('nobody')('menus')).status, 404);
    const cat = await (await app.pubFor('marco')('menus')).json();
    assert.equal(cat.chef.name, 'Marco');
    assert.equal(cat.menus.length, 4, 'new chefs start with the sample menus');
    const home = await fetch(`${app.url}/`, { redirect: 'manual' });
    assert.equal(home.status, 302);
    assert.equal(home.headers.get('location'), '/c/lisa');
  });
});

test('sign-in sets a private session cookie and sign-out ends it', async () => {
  await withApp({ signInAs: null }, async app => {
    const bad = await fetch(`${app.url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: LISA.email, password: 'wrong-password' }) });
    assert.equal(bad.status, 401);
    assert.match((await bad.json()).error, /don’t match/);
    const res = await fetch(`${app.url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: ' LISA@example.com ', password: LISA.password }) });
    assert.equal(res.status, 200);
    const setCookie = res.headers.get('set-cookie');
    assert.match(setCookie, /^dnd_session=[a-f0-9]{64}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=1209600; Secure$/);
    const cookie = setCookie.split(';')[0];
    const me = await (await fetch(`${app.url}/api/auth/me`, { headers: { cookie } })).json();
    assert.equal(me.chef.slug, 'lisa');
    assert.ok(!('password_hash' in me.chef) && !JSON.stringify(me).includes('scrypt'));
    assert.equal((await fetch(`${app.url}/api/auth/logout`, { method: 'POST', headers: { cookie } })).status, 200);
    assert.equal((await fetch(`${app.url}/api/auth/me`, { headers: { cookie } })).status, 401);
    assert.equal((await fetch(`${app.url}/api/desk/requests`, { headers: { cookie: 'dnd_session=' + 'a'.repeat(64) } })).status, 401);
  });
});

test('repeated wrong passwords are slowed down', async () => {
  await withApp({ signInAs: null }, async app => {
    const attempt = password => fetch(`${app.url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: LISA.email, password }) });
    for (let i = 0; i < 8; i++) assert.equal((await attempt('nope-nope-nope')).status, 401);
    const locked = await attempt(LISA.password);
    assert.equal(locked.status, 429);
    assert.match((await locked.json()).error, /15 minutes/);
  });
});

test('passwords are stored as salted hashes', () => {
  const a = hashPassword('correct-horse-battery'), b = hashPassword('correct-horse-battery');
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$[a-f0-9]{32}\$[a-f0-9]{128}$/);
  assert.ok(checkPassword('correct-horse-battery', a));
  assert.ok(!checkPassword('correct-horse-batterY', a));
});

test('chef settings can never exceed the platform limits', () => {
  const s = applyPlatformLimits({ windowDays: 5000, minLeadDays: 0, maxDinnersPerDay: 9, minGuests: 0, maxGuests: 200 });
  assert.equal(s.windowDays, platform.limits.booking.maxWindowDays);
  assert.equal(s.minLeadDays, platform.limits.booking.minLeadDays);
  assert.equal(s.maxDinnersPerDay, platform.limits.dinner.maxDinnersPerDay);
  assert.equal(s.minGuests, 1);
  assert.equal(s.maxGuests, platform.limits.dinner.maxGuests);
});

test('a chef who asks for 200 guests still gets the platform ceiling', async () => {
  await withApp({ chefs: [{ ...LISA, settings: { maxGuests: 200 } }] }, async app => {
    const cat = await (await app.pub('menus')).json();
    assert.ok(cat.menus.every(m => m.guests.max === 12));
    assert.match((await (await app.request({ guestCount: 40 })).json()).error, /2 to 12 guests/);
    assert.equal((await app.request({ guestCount: 12 })).status, 201);
  });
});

test('services that are switched off or not launched cannot be booked', async () => {
  await withApp(async app => {
    const cat = await (await app.pub('menus')).json();
    assert.deepEqual(Object.keys(cat.services), ['dinner'], 'prep services are not live yet');
    app.db.prepare("UPDATE chefs SET services_json = ? WHERE slug = 'lisa'").run(JSON.stringify({ dinner: false, inHomePrep: true }));
    const off = await (await app.pub('menus')).json();
    assert.deepEqual(off.menus, []);
    assert.deepEqual(off.services, {}, 'a service the platform has not launched stays off even if a chef switches it on');
    assert.match((await (await app.request()).json()).error, /isn’t taking dinner bookings/);
  });
});
