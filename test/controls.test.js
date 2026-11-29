import test from 'node:test';
import assert from 'node:assert/strict';
import { withApp, LISA, MARCO } from './helpers.js';

const getMenus = async app => (await (await app.desk('menus')).json()).menus;
const put = (app, path, body, desk = app.desk) => desk(path, { method: 'PUT', body: JSON.stringify(body) });

test('a chef changes prices and customers see them right away', async () => {
  await withApp(async app => {
    const steak = (await getMenus(app)).find(m => m.id === 'steakhouse');
    assert.equal(steak.active, true);
    const res = await put(app, 'menus/steakhouse', { ...steak, pricing: { chefFeeForTwo: 225, perExtraGuest: 80 }, groceryEstimateForTwo: { low: 100, high: 140 } });
    assert.equal(res.status, 200);
    const q = (await (await app.pub('quote?menu=steakhouse&guests=4')).json()).quote;
    assert.equal(q.chefFee, 225 + 2 * 80);
    const page = await (await app.pub('menus')).json();
    assert.equal(page.menus.find(m => m.id === 'steakhouse').quoteForTwo.chefFee, 225);
  });
});

test('a chef decides which ingredients they bring and what to charge', async () => {
  await withApp(async app => {
    const menu = (await getMenus(app)).find(m => m.id === 'amalfi-coast');
    const ingredients = menu.ingredients.map(i => i.item === 'Fresh mint' ? { ...i, suppliedBy: 'chef', chefPrice: 3, note: 'From my garden' } : i)
      .filter(i => i.item !== 'Calabrian chili honey');
    assert.equal((await put(app, 'menus/amalfi-coast', { ...menu, ingredients })).status, 200);
    const cat = await (await app.pub('menus')).json();
    const amalfi = cat.menus.find(m => m.id === 'amalfi-coast');
    assert.deepEqual(amalfi.chefBrings.map(c => c.item), ['Fresh mint', 'Saffron threads']);
    assert.ok(!amalfi.groceryListForTwo.some(g => g.item === 'Fresh mint'));
    assert.equal(amalfi.quoteForTwo.chefSuppliesTotal, 11);
  });
});

test('menu edits must stay inside the platform limits', async () => {
  await withApp(async app => {
    const menu = (await getMenus(app))[0];
    const reason = async change => (await (await put(app, `menus/${menu.id}`, { ...menu, ...change })).json()).error;
    assert.match(await reason({ pricing: { chefFeeForTwo: 10, perExtraGuest: 50 } }), /between \$50 and \$2,000/);
    assert.match(await reason({ pricing: { chefFeeForTwo: 'lots', perExtraGuest: 50 } }), /dollar amount/);
    assert.match(await reason({ maxGuests: 200 }), /Most guests must be a whole number from 2 to 12/);
    assert.match(await reason({ name: '' }), /Give the menu a name/);
    assert.match(await reason({ courses: [] }), /at least one course/);
    assert.match(await reason({ courses: Array(7).fill({ course: 'x', dish: 'y' }) }), /up to 6 courses/);
    assert.match(await reason({ groceryEstimateForTwo: { low: 90, high: 50 } }), /at least the low/);
    assert.match(await reason({ ingredients: menu.ingredients.map(i => ({ ...i, suppliedBy: 'chef', chefPrice: 1 })) }), /at least one grocery/);
    assert.match(await reason({ ingredients: [{ item: 'Saffron', qty: 1, unit: 'g', suppliedBy: 'chef', chefPrice: 900 }, { item: 'Rice', qty: 1, unit: 'cup' }] }), /between \$0 and \$200/);
    const res = await put(app, `menus/${menu.id}`, { ...menu, name: '<script>x</script>  Truffle   night ', requires: ['grill', 'jetpack'] });
    const saved = (await res.json()).menu;
    assert.equal(saved.name, '<script>x</script> Truffle night', 'stored as plain text; the page escapes it');
    assert.deepEqual(saved.requires, ['grill'], 'only known equipment');
  });
});

test('hidden menus disappear from the page but at least one must stay', async () => {
  await withApp(async app => {
    const menus = await getMenus(app);
    for (const m of menus.slice(0, 3)) assert.equal((await put(app, `menus/${m.id}`, { ...m, active: false })).status, 200);
    const page = await (await app.pub('menus')).json();
    assert.deepEqual(page.menus.map(m => m.id), [menus[3].id]);
    assert.equal((await app.request({ menuId: menus[0].id })).status, 400, 'a hidden menu cannot be booked');
    const last = await put(app, `menus/${menus[3].id}`, { ...menus[3], active: false });
    assert.equal(last.status, 400);
    assert.match((await last.json()).error, /at least one menu/);
  });
});

test('duplicating a menu makes a hidden copy to finish', async () => {
  await withApp(async app => {
    const res = await app.desk('menus/steakhouse/duplicate', { method: 'POST', body: '{}' });
    assert.equal(res.status, 201);
    const { menu } = await res.json();
    assert.equal(menu.id, 'steakhouse-2');
    assert.equal(menu.name, 'Steakhouse at Home (copy)');
    assert.equal(menu.active, false);
    assert.equal((await getMenus(app)).length, 5);
    assert.equal((await (await app.pub('menus')).json()).menus.length, 4);
    assert.equal((await (await app.desk('menus/steakhouse/duplicate', { method: 'POST', body: '{}' })).json()).menu.id, 'steakhouse-3');
  });
});

test('chefs cannot edit each other’s menus', async () => {
  await withApp({ chefs: [LISA, MARCO] }, async app => {
    const marcoDesk = app.deskAs(await app.signIn(MARCO));
    const lisaMenu = (await getMenus(app))[0];
    await put(app, `menus/${lisaMenu.id}`, { ...lisaMenu, pricing: { chefFeeForTwo: 300, perExtraGuest: 90 } });
    const marcoMenu = (await (await marcoDesk('menus')).json()).menus.find(m => m.id === lisaMenu.id);
    assert.notEqual(marcoMenu.pricing.chefFeeForTwo, 300, 'same sample menu, separate copies');
    assert.equal((await (await app.pubFor('marco')('menus')).json()).menus[0].quoteForTwo.chefFee, 175);
    assert.equal((await fetch(`${app.url}/api/desk/menus/${lisaMenu.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  });
});

test('settings change the booking rules, services and page', async () => {
  await withApp(async app => {
    const res = await put(app, 'settings', {
      booking: { windowDays: 90, minLeadDays: 7, maxDinnersPerDay: 2, minGuests: 2, maxGuests: 6 },
      services: { dinner: true, inHomePrep: true },
      branding: { tagline: 'Dinner, handled.', accent: '#7fa7b5' },
      intro: 'Trained at a Scottsdale culinary school. I cook for two like it’s a tasting menu.',
      serviceArea: 'Mesa, Gilbert and Tempe'
    });
    assert.equal(res.status, 200);
    const { chef } = await res.json();
    assert.equal(chef.settings.windowDays, 90);
    assert.equal(chef.services.inHomePrep, false, 'not launched yet, so it stays off');
    const page = await (await app.pub('menus')).json();
    assert.equal(page.booking.earliest, '2026-12-06');
    assert.equal(page.booking.latest, '2027-02-27');
    assert.equal(page.branding.tagline, 'Dinner, handled.');
    assert.equal(page.branding.accent, '#7fa7b5');
    assert.equal(page.chef.serviceArea, 'Mesa, Gilbert and Tempe');
    assert.match(page.chef.intro, /tasting menu/);
    assert.ok(page.menus.every(m => m.guests.max <= 6));
  });
});

test('bad settings are refused with a reason', async () => {
  await withApp(async app => {
    const base = { booking: { windowDays: 30, minLeadDays: 5, maxDinnersPerDay: 1, minGuests: 2, maxGuests: 8 }, services: { dinner: true }, branding: {} };
    const reason = async change => (await (await put(app, 'settings', { ...base, ...change })).json()).error;
    assert.match(await reason({ booking: { ...base.booking, minLeadDays: 1 } }), /from 3 to 60/);
    assert.match(await reason({ booking: { ...base.booking, windowDays: 900 } }), /from 7 to 365/);
    assert.match(await reason({ booking: { ...base.booking, maxDinnersPerDay: 5 } }), /from 1 to 2/);
    assert.match(await reason({ booking: { ...base.booking, minGuests: 6, maxGuests: 4 } }), /at least the fewest/);
    assert.match(await reason({ services: { dinner: false } }), /at least one service/);
    const ok = await (await put(app, 'settings', { ...base, branding: { accent: 'red', tagline: '' } })).json();
    assert.equal(ok.chef.branding.accent, '#d69c73', 'only the curated colors are accepted');
  });
});
