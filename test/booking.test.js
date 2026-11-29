import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';
import { menus } from '../config/menus.js';
import { bookingSettings } from '../config/business.js';
import { quote, groceryList, findMenu, bookingWindow, checkDinnerDate, groceryDeliveryDate, publicCatalog, addDays } from '../booking.js';

const settings = bookingSettings({});
const TODAY = '2026-11-29';

test('every menu is complete and internally consistent', () => {
  assert.equal(menus.length, 4);
  assert.equal(new Set(menus.map(m => m.id)).size, 4);
  for (const m of menus) {
    assert.ok(m.courses.length >= 3, `${m.id} courses`);
    assert.ok(m.ingredients.some(i => i.suppliedBy === 'customer'), `${m.id} customer items`);
    for (const i of m.ingredients) {
      assert.ok(['customer', 'chef'].includes(i.suppliedBy));
      assert.ok(i.qty > 0 && i.unit, `${m.id} ${i.item} quantity`);
      if (i.suppliedBy === 'chef') assert.ok(i.chefPrice > 0, `${m.id} ${i.item} chef price`);
    }
    assert.ok(m.groceryEstimateForTwo.low <= m.groceryEstimateForTwo.high);
  }
  assert.deepEqual(findMenu('steakhouse').requires, ['grill']);
});

test('quotes add the chef fee, extra guests and chef-supplied items', () => {
  const two = quote(findMenu('steakhouse'), 2);
  assert.equal(two.chefFee, 195);
  assert.equal(two.chefSuppliesTotal, 7);
  assert.equal(two.dueToBusiness, 202);
  assert.deepEqual(two.groceryEstimate, { low: 95, high: 130 });
  assert.deepEqual(two.totalEstimate, { low: 295, high: 330 });
  const four = quote(findMenu('steakhouse'), 4);
  assert.equal(four.chefFee, 195 + 2 * 75);
  assert.equal(four.chefSuppliesTotal, 14);
  assert.deepEqual(four.groceryEstimate, { low: 190, high: 260 });
});

test('grocery lists scale, keep whole items whole, and leave out chef items', () => {
  const list = groceryList(findMenu('steakhouse'), 3);
  const get = name => list.find(i => i.item.startsWith(name));
  assert.equal(get('Iceberg').qty, 2);
  assert.equal(get('Thick-cut bacon').qty, 12);
  assert.equal(get('Baby gold potatoes').qty, 2.25);
  assert.equal(get('Mayonnaise').pantry, true);
  assert.ok(!list.some(i => /rub|finishing salt/i.test(i.item)));
});

test('the booking window follows the owner settings', () => {
  assert.deepEqual(bookingWindow(settings, TODAY), { earliest: '2026-12-04', latest: '2026-12-29' });
  const sixMonths = bookingSettings({ BOOKING_WINDOW_DAYS: '180' });
  assert.equal(bookingWindow(sixMonths, TODAY).latest, addDays(TODAY, 180));
  assert.equal(bookingSettings({ BOOKING_WINDOW_DAYS: 'lots' }).windowDays, 30);
  const tooSoon = bookingSettings({ BOOKING_MIN_LEAD_DAYS: '1' });
  assert.equal(bookingWindow(tooSoon, TODAY).earliest, '2026-12-02', 'lead time never shorter than grocery delivery allows');
  assert.equal(groceryDeliveryDate('2026-12-12', settings), '2026-12-10');
  assert.equal(checkDinnerDate('2026-12-03', settings, TODAY).ok, false);
  assert.equal(checkDinnerDate('2026-12-30', settings, TODAY).ok, false);
  assert.equal(checkDinnerDate('2026-02-30', settings, TODAY).ok, false);
  assert.deepEqual(checkDinnerDate('2026-12-12', settings, TODAY), { ok: true, groceryDelivery: '2026-12-10' });
});

test('the public catalog shows prices and lists but not internal notes', () => {
  const cat = publicCatalog(settings, TODAY);
  assert.equal(cat.business.chef.name, 'Lisa');
  assert.equal(cat.booking.earliest, '2026-12-04');
  const steak = cat.menus.find(m => m.id === 'steakhouse');
  assert.match(steak.requires[0].label, /gas grill or pellet grill/);
  assert.equal(steak.quoteForTwo.dueToBusiness, 202);
  assert.ok(!('chefPrice' in steak.chefBrings[0]));
  assert.ok(!('pricing' in steak));
});

async function withServer(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-book-'));
  const quiet = { config: { ownerEmail: '', customerEmails: 'off' }, async send() {} };
  const server = await createApp({ databasePath: join(dir, 'b.sqlite'), adminToken: 'test-secret-long-enough', mailer: quiet, settings, today: () => TODAY });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try { await fn(`http://127.0.0.1:${server.address().port}`); }
  finally { await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); }
}
const base = { name: 'Lee Park', email: 'lee@example.com', phone: '480-555-0199', eventDate: '2026-12-12', guestCount: 2, postalCode: '85201' };
const post = (url, body) => fetch(`${url}/api/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('the steak dinner needs a confirmed grill', async () => {
  await withServer(async url => {
    const without = await post(url, { ...base, menuId: 'steakhouse' });
    assert.equal(without.status, 400);
    assert.match((await without.json()).error, /grill/);
    const withGrill = await post(url, { ...base, menuId: 'steakhouse', equipment: ['grill'] });
    assert.equal(withGrill.status, 201);
    const body = await withGrill.json();
    assert.equal(body.groceryDelivery, '2026-12-10');
    assert.equal(body.estimate.dueToBusiness, 202);
    const { requests } = await (await fetch(`${url}/api/admin/requests`, { headers: { Authorization: 'Bearer test-secret-long-enough' } })).json();
    assert.equal(requests[0].grocery_delivery_date, '2026-12-10');
    assert.equal(requests[0].equipment_confirmed, 'grill');
    assert.equal(requests[0].menu_name, 'Steakhouse at Home');
  });
});

test('requests outside the rules get a clear reason', async () => {
  await withServer(async url => {
    const reason = async body => (await (await post(url, body)).json()).error;
    assert.match(await reason({ ...base, menuId: 'amalfi-coast', eventDate: '2026-12-01' }), /soonest available dinner date is 2026-12-04/);
    assert.match(await reason({ ...base, menuId: 'amalfi-coast', eventDate: '2027-02-01' }), /up to 30 days ahead/);
    assert.match(await reason({ ...base, menuId: 'amalfi-coast', guestCount: 12 }), /2 to 8 guests/);
    assert.match(await reason({ ...base, menuId: 'signature' }), /Choose a dinner/);
    assert.match(await reason({ ...base, menuId: 'amalfi-coast', postalCode: '852' }), /ZIP/);
    const menusRes = await (await fetch(`${url}/api/menus`)).json();
    assert.equal(menusRes.menus.length, 4);
  });
});

test('the quote endpoint prices any guest count within limits', async () => {
  await withServer(async url => {
    const four = await (await fetch(`${url}/api/quote?menu=steakhouse&guests=4`)).json();
    assert.equal(four.quote.chefFee, 345);
    assert.equal((await fetch(`${url}/api/quote?menu=steakhouse&guests=9`)).status, 400);
    assert.equal((await fetch(`${url}/api/quote?menu=nope`)).status, 404);
  });
});
