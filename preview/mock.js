// Preview only: stands in for the DND server inside the browser, with sample data.
// It uses the real pricing, date and menu-checking code, so numbers and rules match the live site.
// Data is kept in this browser (localStorage); "Reset sample data" starts over.
import { publicCatalog, quote, findMenu, menuName, guestLimits, checkDinnerDate, bookingWindow, addDays, todayIn } from './booking.js';
import { validateMenu, ACCENTS } from './controls.js';
import { menus as starterMenus } from './config/menus.js';
import { platform, applyPlatformLimits } from './config/platform.js';
import { chefDefaults } from './config/business.js';

const KEY = 'dnd-preview-v1';
const STATUSES = ['new', 'contacted', 'quoted', 'confirmed', 'closed'];
const LISA_LOGIN = { email: 'lisa@dnd.demo', password: 'lisa-date-night' };
const today = () => todayIn('America/Phoenix');
const uuid = () => crypto.randomUUID();
const clone = o => JSON.parse(JSON.stringify(o));

function seed() {
  const t = today();
  const st = {
    signedIn: false,
    chef: {
      slug: 'lisa', name: 'Lisa', email: LISA_LOGIN.email, timeZone: 'America/Phoenix',
      intro: 'I cook restaurant-quality dinners in your kitchen, serve them course by course, and leave the kitchen cleaner than I found it.',
      serviceArea: 'Mesa, Gilbert, Chandler and Tempe',
      booking: { ...chefDefaults.booking, windowDays: 45 },
      services: { dinner: true, inHomePrep: false, offsitePrep: false },
      branding: { accent: '#d69c73', tagline: 'Stay in. Let me cook for you.' }
    },
    menus: starterMenus.map(m => ({ ...clone(m), active: true })),
    requests: [], blocks: []
  };
  const chef = hydrate(st);
  const add = (r, extra = {}) => {
    const menu = findMenu(chef, r.menuId);
    const row = {
      id: uuid(), created_at: new Date(Date.now() - Math.random() * 3 * 86400000).toISOString(),
      name: r.name, email: r.email, phone: '480-555-0142', event_date: r.eventDate, guest_count: r.guestCount || 2,
      menu_id: r.menuId, occasion: r.occasion || '', postal_code: '85201', dietary_notes: r.dietary || '', kitchen_notes: r.kitchen || '', message: r.message || '',
      status: 'new', admin_notes: '', quote_amount: null, confirmed_time: '', updated_at: null,
      grocery_delivery_date: addDays(r.eventDate, -2), equipment_confirmed: (menu.requires || []).join(','),
      estimate_json: JSON.stringify(quote(menu, r.guestCount || 2)), ...extra
    };
    st.requests.push(row);
  };
  add({ name: 'Ana and Marco Ruiz', email: 'ana@example.com', menuId: 'oaxacan-evening', eventDate: addDays(t, 6), occasion: 'Tenth anniversary', dietary: 'Marco is allergic to shellfish.', message: 'We honeymooned in Oaxaca. Anything that takes us back.' },
    { status: 'confirmed', confirmed_time: '17:00', quote_amount: 192, admin_notes: 'Called Sunday. Mole from the Oaxacan market on Main St. No shellfish anywhere in the kitchen.', updated_at: new Date().toISOString() });
  add({ name: 'Dana Whitfield', email: 'dana@example.com', menuId: 'steakhouse', eventDate: addDays(t, 9), occasion: 'His birthday', kitchen: 'Pellet grill on the patio.' },
    { status: 'confirmed', confirmed_time: '17:30', updated_at: new Date().toISOString() });
  add({ name: 'Jordan Price', email: 'jordan@example.com', menuId: 'truffle-mushroom', eventDate: addDays(t, 13), guestCount: 4, occasion: 'Double date', dietary: 'One vegetarian guest.' });
  add({ name: 'Lena Okafor', email: 'lena@example.com', menuId: 'amalfi-coast', eventDate: addDays(t, 20), occasion: 'Proposal', message: 'Please text me, not my partner. It’s a surprise!' },
    { status: 'contacted', admin_notes: 'Texted Lena. Wants a ring moment between risotto and the cod.', updated_at: new Date().toISOString() });
  add({ name: 'Sam Chen', email: 'sam@example.com', menuId: 'amalfi-coast', eventDate: addDays(t, 27), dietary: 'Gluten-free, please.' });
  st.blocks.push({ id: uuid(), start_date: addDays(t, 15), end_date: addDays(t, 17), note: 'Culinary competition', created_at: new Date().toISOString() });
  return st;
}

let memory = null;
function load() {
  try { const raw = localStorage.getItem(KEY); if (raw) return JSON.parse(raw); } catch {}
  return memory || (memory = seed());
}
function save(st) { memory = st; try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {} }

function hydrate(st) {
  const services = { ...st.chef.services };
  for (const k of Object.keys(services)) if (!platform.services[k]?.live) services[k] = false;
  return { ...st.chef, id: 'lisa', settings: applyPlatformLimits(st.chef.booking), services, menus: st.menus.filter(m => m.active) };
}
const deskProfile = st => {
  const c = hydrate(st);
  return { id: c.id, slug: c.slug, name: c.name, email: c.email, intro: c.intro, serviceArea: c.serviceArea, settings: c.settings, services: c.services, branding: c.branding,
    accents: ACCENTS, platformServices: platform.services, limits: platform.limits, pageUrl: 'index.html',
    feedUrl: 'Your private calendar link appears here on the live site.' };
};
const withMenu = (chef, r) => ({ ...r, menu_name: menuName(chef, r.menu_id) });
function conflict(st, chef, date, excludeId = '') {
  if (st.blocks.some(b => b.start_date <= date && b.end_date >= date)) return `${chef.name} is not available on that date.`;
  if (st.requests.filter(r => r.status === 'confirmed' && r.event_date === date && r.id !== excludeId).length >= chef.settings.maxDinnersPerDay) return `${chef.name} is already booked on that date.`;
  return null;
}
function availability(st, chef) {
  const { earliest, latest } = bookingWindow(chef.settings, today());
  const unavailable = [];
  for (let d = earliest; d <= latest; d = addDays(d, 1)) if (conflict(st, chef, d)) unavailable.push(d);
  return { earliest, latest, unavailable };
}

const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

async function handle(path, method, url, body) {
  const st = load();
  const chef = hydrate(st);
  let m;
  // Public booking page (any chef address shows Lisa in the preview).
  if ((m = path.match(/^\/api\/c\/[^/]*\/(.+)$/))) {
    const rest = m[1];
    if (rest === 'menus') return reply(200, publicCatalog(chef, today()));
    if (rest === 'availability') return reply(200, availability(st, chef));
    if (rest === 'quote') {
      const menu = findMenu(chef, url.searchParams.get('menu'));
      if (!menu) return reply(404, { error: 'Choose a dinner.' });
      const g = Number(url.searchParams.get('guests') || 2), lim = guestLimits(menu, chef.settings);
      if (!Number.isInteger(g) || g < lim.min || g > lim.max) return reply(400, { error: `${menu.name} is for ${lim.min} to ${lim.max} guests.` });
      return reply(200, { quote: quote(menu, g) });
    }
    if (rest === 'requests' && method === 'POST') {
      const menu = findMenu(chef, str(body.menuId, 60));
      if (!str(body.name, 120)) return reply(400, { error: 'Enter your name.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(body.email, 254))) return reply(400, { error: 'Enter a valid email address.' });
      if (!/^[-+()\d\s.]{7,35}$/.test(str(body.phone, 35))) return reply(400, { error: 'Enter a phone number we can reach you at.' });
      if (!menu) return reply(400, { error: 'Choose a dinner.' });
      const g = Number(body.guestCount), lim = guestLimits(menu, chef.settings);
      if (!Number.isInteger(g) || g < lim.min || g > lim.max) return reply(400, { error: `${menu.name} is for ${lim.min} to ${lim.max} guests.` });
      const date = checkDinnerDate(str(body.eventDate, 10), chef.settings, today());
      if (!date.ok) return reply(400, { error: date.error });
      const taken = conflict(st, chef, body.eventDate);
      if (taken) return reply(409, { error: `${taken} Choose another date.` });
      if (!/^\d{5}(?:-\d{4})?$/.test(str(body.postalCode, 15))) return reply(400, { error: 'Enter the 5-digit ZIP code where the dinner will be.' });
      if ((menu.requires || []).some(r => !(body.equipment || []).includes(r))) return reply(400, { error: `${menu.name} needs a working gas grill or pellet grill. Confirm you have one, or choose another dinner.` });
      const estimate = quote(menu, g);
      const row = { id: uuid(), created_at: new Date().toISOString(), name: str(body.name, 120), email: str(body.email, 254), phone: str(body.phone, 35), event_date: body.eventDate,
        guest_count: g, menu_id: menu.id, occasion: str(body.occasion, 100), postal_code: str(body.postalCode, 15), dietary_notes: str(body.dietaryNotes, 1000),
        kitchen_notes: str(body.kitchenNotes, 1000), message: str(body.message, 1500), status: 'new', admin_notes: '', quote_amount: null, confirmed_time: '', updated_at: null,
        grocery_delivery_date: date.groceryDelivery, equipment_confirmed: (menu.requires || []).join(','), estimate_json: JSON.stringify(estimate) };
      st.requests.push(row); save(st);
      return reply(201, { id: row.id, status: 'new', groceryDelivery: date.groceryDelivery, estimate });
    }
    return reply(404, { error: 'Not found.' });
  }
  // Sign-in.
  if (path === '/api/auth/login') {
    if (String(body.email || '').trim().toLowerCase() !== LISA_LOGIN.email || body.password !== LISA_LOGIN.password) return reply(401, { error: 'That email and password don’t match.' });
    st.signedIn = true; save(st); return reply(200, { chef: deskProfile(st) });
  }
  if (path === '/api/auth/logout') { st.signedIn = false; save(st); return reply(200, { ok: true }); }
  if (path === '/api/auth/me') return st.signedIn ? reply(200, { chef: deskProfile(st) }) : reply(401, { error: 'Sign in to continue.' });
  // The chef desk.
  if ((m = path.match(/^\/api\/desk\/(.+)$/))) {
    if (!st.signedIn) return reply(401, { error: 'Sign in to continue.' });
    const rest = m[1];
    if (rest === 'requests' && method === 'GET') return reply(200, { statuses: STATUSES, requests: [...st.requests].sort((a, b) => b.created_at.localeCompare(a.created_at)).map(r => withMenu(chef, r)) });
    if ((m = rest.match(/^requests\/(.+)$/)) && method === 'PATCH') {
      const r = st.requests.find(x => x.id === m[1]);
      if (!r) return reply(404, { error: 'Request not found.' });
      if ('status' in body && !STATUSES.includes(body.status)) return reply(400, { error: 'Invalid status.' });
      if ('confirmedTime' in body && body.confirmedTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.confirmedTime)) return reply(400, { error: 'Use a time like 18:30.' });
      if ('quoteAmount' in body && body.quoteAmount !== null && !(typeof body.quoteAmount === 'number' && body.quoteAmount >= 0 && body.quoteAmount <= 100000)) return reply(400, { error: 'Quote must be an amount between $0 and $100,000.' });
      if (body.status === 'confirmed' && r.status !== 'confirmed') { const c = conflict(st, chef, r.event_date, r.id); if (c) return reply(409, { error: `Can't confirm: ${c} Unblock the date or close the other dinner first.` }); }
      if ('status' in body) r.status = body.status;
      if ('adminNotes' in body) r.admin_notes = String(body.adminNotes).trim().slice(0, 4000);
      if ('quoteAmount' in body) r.quote_amount = body.quoteAmount;
      if ('confirmedTime' in body) r.confirmed_time = body.confirmedTime;
      r.updated_at = new Date().toISOString(); save(st);
      return reply(200, { request: withMenu(chef, r) });
    }
    if (rest === 'calendar') {
      const from = url.searchParams.get('from') || today(), to = url.searchParams.get('to') || from;
      return reply(200, {
        blocks: st.blocks.filter(b => b.end_date >= from && b.start_date <= to),
        requests: st.requests.filter(r => r.status !== 'closed' && ((r.event_date >= from && r.event_date <= to) || (r.grocery_delivery_date >= from && r.grocery_delivery_date <= to))).map(r => withMenu(chef, r)),
        settings: { maxDinnersPerDay: chef.settings.maxDinnersPerDay }, earliest: availability(st, chef).earliest
      });
    }
    if (rest === 'blocks' && method === 'POST') {
      const s = body.startDate, e = body.endDate || body.startDate;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '') || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return reply(400, { error: 'Choose the first and last day to block.' });
      if (e < s) return reply(400, { error: 'The last day must be on or after the first day.' });
      const clash = st.requests.filter(r => r.status === 'confirmed' && r.event_date >= s && r.event_date <= e);
      if (clash.length) return reply(409, { error: `Those dates include a confirmed dinner: ${clash.map(c => `${c.name} on ${c.event_date}`).join(', ')}. Move or close it first.` });
      const block = { id: uuid(), start_date: s, end_date: e, note: str(body.note, 200), created_at: new Date().toISOString() };
      st.blocks.push(block); save(st); return reply(201, { block });
    }
    if ((m = rest.match(/^blocks\/(.+)$/)) && method === 'DELETE') { st.blocks = st.blocks.filter(b => b.id !== m[1]); save(st); return reply(200, { removed: m[1] }); }
    if (rest === 'menus' && method === 'GET') return reply(200, { menus: st.menus, limits: platform.limits.dinner, units: ['oz', 'lb', 'cup', 'tbsp', 'tsp', 'g', 'each', 'bunch', 'head', 'pint', 'package', 'bag', 'jar', 'bottle'], equipment: {} });
    if ((m = rest.match(/^menus\/([^/]+)\/duplicate$/)) && method === 'POST') {
      const src = st.menus.find(x => x.id === m[1]);
      if (!src) return reply(404, { error: 'Menu not found.' });
      let n = 2, id; do { id = `${src.id.replace(/-\d+$/, '')}-${n++}`; } while (st.menus.some(x => x.id === id));
      const copy = { ...clone(src), id, name: `${src.name} (copy)`.slice(0, 60), active: false };
      st.menus.push(copy); save(st); return reply(201, { menu: copy });
    }
    if ((m = rest.match(/^menus\/([^/]+)$/)) && method === 'PUT') {
      const i = st.menus.findIndex(x => x.id === m[1]);
      if (i < 0) return reply(404, { error: 'Menu not found.' });
      const v = validateMenu(body, m[1]);
      if (v.error) return reply(400, { error: v.error });
      const active = body.active !== false;
      if (!active && !st.menus.some((x, j) => j !== i && x.active)) return reply(400, { error: 'Keep at least one menu showing on your page.' });
      st.menus[i] = { ...v.menu, active }; save(st); return reply(200, { menu: st.menus[i] });
    }
    if (rest === 'settings' && method === 'PUT') {
      const b = body.booking || {}, L = platform.limits;
      const int = (v, lo, hi) => Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi;
      if (!int(b.windowDays, 7, L.booking.maxWindowDays)) return reply(400, { error: `How far ahead customers can book (days) must be a whole number from 7 to ${L.booking.maxWindowDays}.` });
      if (!int(b.minLeadDays, L.booking.minLeadDays, 60)) return reply(400, { error: `The soonest a dinner can be booked (days) must be a whole number from ${L.booking.minLeadDays} to 60.` });
      if (!int(b.maxDinnersPerDay, 1, L.dinner.maxDinnersPerDay)) return reply(400, { error: `Dinners per day must be a whole number from 1 to ${L.dinner.maxDinnersPerDay}.` });
      if (!int(b.minGuests, 1, L.dinner.maxGuests) || !int(b.maxGuests, 1, L.dinner.maxGuests)) return reply(400, { error: `Guests must be a whole number from 1 to ${L.dinner.maxGuests}.` });
      if (Number(b.maxGuests) < Number(b.minGuests)) return reply(400, { error: 'Most guests must be at least the fewest guests.' });
      if (Number(b.minLeadDays) >= Number(b.windowDays)) return reply(400, { error: 'The booking window must be longer than the soonest booking.' });
      const services = {}; for (const k of Object.keys(platform.services)) services[k] = Boolean(body.services?.[k]) && platform.services[k].live;
      if (!Object.values(services).some(Boolean)) return reply(400, { error: 'Keep at least one service turned on, or customers can’t book you.' });
      Object.assign(st.chef, {
        booking: { ...st.chef.booking, windowDays: Number(b.windowDays), minLeadDays: Number(b.minLeadDays), maxDinnersPerDay: Number(b.maxDinnersPerDay), minGuests: Number(b.minGuests), maxGuests: Number(b.maxGuests) },
        services, intro: str(body.intro, 280) || st.chef.intro, serviceArea: str(body.serviceArea, 80),
        branding: { accent: ACCENTS.includes(body.branding?.accent) ? body.branding.accent : st.chef.branding.accent, tagline: str(body.branding?.tagline, 70) || st.chef.branding.tagline }
      });
      save(st); return reply(200, { chef: deskProfile(st) });
    }
    return reply(404, { error: 'Not found.' });
  }
  return null;
}

const realFetch = window.fetch.bind(window);
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href);
  if (!url.pathname.startsWith('/api/')) return realFetch(input, init);
  let body = {};
  try { body = init.body ? JSON.parse(init.body) : {}; } catch {}
  const res = await handle(url.pathname, (init.method || 'GET').toUpperCase(), url, body);
  return res || reply(404, { error: 'Not found.' });
};

// The preview frame can't show confirm dialogs; don't let that block saving or switching.
window.confirm = () => true;

// A slim bar so it's clear this is a preview, with links between the two pages.
function bar() {
  const desk = /admin\.html$/.test(location.pathname);
  const el = document.createElement('div');
  el.className = 'preview-bar';
  el.innerHTML = `<span>Preview with sample data. Nothing is sent or charged.</span>
    <nav><a href="index.html"${desk ? '' : ' aria-current="page"'}>Lisa’s booking page</a><a href="admin.html"${desk ? ' aria-current="page"' : ''}>Lisa’s chef desk</a>
    <button type="button">Reset sample data</button></nav>
    ${desk ? `<span class="preview-login">Sign in: ${LISA_LOGIN.email} / ${LISA_LOGIN.password}</span>` : ''}`;
  el.querySelector('button').addEventListener('click', () => { try { localStorage.removeItem(KEY); } catch {} memory = null; location.reload(); });
  document.body.prepend(el);
  if (desk) {
    const email = document.querySelector('#email'), pw = document.querySelector('#password');
    if (email && !email.value) email.value = LISA_LOGIN.email;
    if (pw && !pw.value) pw.value = LISA_LOGIN.password;
  }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bar); else bar();
