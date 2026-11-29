import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createMailer, requestEmails, emailConfig } from './mailer.js';
import { findMenu, menuName, guestLimits, quote, checkDinnerDate, publicCatalog, todayIn } from './booking.js';
import { setupCalendar, dateConflict, availability, addBlock, removeBlock, calendarRange, calendarFeed } from './calendar.js';
import { setupChefs, adoptOrphans, createChef, chefBySlug, chefById, firstChef, login, logout, chefForSession, loginLimiter } from './chefs.js';
import { deskMenus, saveMenu, duplicateMenu, saveSettings, ACCENTS, unitSuggestions } from './controls.js';
import { equipment } from './config/menus.js';
import { platform } from './config/platform.js';

const publicRoot = resolve('public');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
const STATUSES = ['new', 'contacted', 'quoted', 'confirmed', 'closed'];
const COOKIE = 'dnd_session';

export async function createApp({
  databasePath = 'data/dnd.sqlite',
  mailer = createMailer(),
  today = chef => todayIn(chef.timeZone),
  siteUrl = (process.env.SITE_URL || '').replace(/\/+$/, ''),
  seed = []            // chefs to create if they don't exist yet (demo data and tests)
} = {}) {
  await mkdir(resolve(databasePath, '..'), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec(`CREATE TABLE IF NOT EXISTS requests (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL,
    email TEXT NOT NULL, phone TEXT NOT NULL, event_date TEXT NOT NULL,
    guest_count INTEGER NOT NULL, menu_id TEXT NOT NULL, occasion TEXT NOT NULL,
    postal_code TEXT NOT NULL, dietary_notes TEXT NOT NULL,
    kitchen_notes TEXT NOT NULL, message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'new'
  )`);
  const existing = new Set(db.prepare('PRAGMA table_info(requests)').all().map(c => c.name));
  const added = { admin_notes: "TEXT NOT NULL DEFAULT ''", quote_amount: 'REAL', confirmed_time: "TEXT NOT NULL DEFAULT ''", updated_at: 'TEXT',
    grocery_delivery_date: "TEXT NOT NULL DEFAULT ''", equipment_confirmed: "TEXT NOT NULL DEFAULT ''", estimate_json: "TEXT NOT NULL DEFAULT ''",
    service: "TEXT NOT NULL DEFAULT 'dinner'" };
  for (const [column, type] of Object.entries(added)) if (!existing.has(column)) db.exec(`ALTER TABLE requests ADD COLUMN ${column} ${type}`);
  setupCalendar(db);
  setupChefs(db);
  for (const s of seed) if (!chefBySlug(db, s.slug)) { const r = createChef(db, s); if (r.error) throw new Error(`Seed chef ${s.slug}: ${r.error}`); }
  adoptOrphans(db);
  const limiter = loginLimiter();

  const withMenu = (chef, row) => row && { ...row, menu_name: menuName(chef, row.menu_id) };
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
    res.end(JSON.stringify(body));
  };
  const sameSecret = (given, secret) => {
    if (!secret) return false;
    const a = Buffer.from(given || ''), b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const cookies = req => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(([k, v]) => k && v).map(([k, v]) => [k, decodeURIComponent(v)]));
  const secure = siteUrl.startsWith('https://') ? '; Secure' : '';
  const sessionCookie = (token, maxAge) => `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
  // The signed-in chef, or null after sending 401.
  const requireChef = (req, res) => {
    const chef = chefForSession(db, cookies(req)[COOKIE]);
    if (!chef) { send(res, 401, { error: 'Sign in to continue.' }); return null; }
    return chef;
  };
  // Changes must be sent as JSON; browsers won't send that cross-site without permission.
  const requireJson = (req, res) => {
    if (req.headers['content-type']?.startsWith('application/json')) return true;
    send(res, 415, { error: 'Send the form as JSON.' }); return false;
  };
  const body = async req => {
    let raw = '';
    for await (const part of req) {
      raw += part;
      if (raw.length > 16_000) throw new Error('Request is too large.');
    }
    try { return raw ? JSON.parse(raw) : {}; } catch { throw new Error('Please submit a valid form.'); }
  };
  const clean = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
  const deskProfile = chef => ({
    id: chef.id, slug: chef.slug, name: chef.name, email: chef.email, intro: chef.intro, serviceArea: chef.serviceArea,
    settings: chef.settings, services: chef.services, branding: chef.branding, accents: ACCENTS,
    platformServices: platform.services, limits: platform.limits, pageUrl: `${siteUrl}/c/${chef.slug}`, feedUrl: `${siteUrl}/calendar/${chef.slug}.ics?key=${chef.feedKey}`
  });

  async function handlePublic(chef, rest, req, res, url) {
    const day = today(chef);
    if (rest === 'menus' && req.method === 'GET') return send(res, 200, publicCatalog(chef, day));
    if (rest === 'availability' && req.method === 'GET') return send(res, 200, availability(db, chef, day));
    if (rest === 'quote' && req.method === 'GET') {
      const menu = findMenu(chef, url.searchParams.get('menu') || '');
      if (!menu) return send(res, 404, { error: 'Choose a dinner.' });
      const guests = Number(url.searchParams.get('guests') || 2);
      const limits = guestLimits(menu, chef.settings);
      if (!Number.isInteger(guests) || guests < limits.min || guests > limits.max) return send(res, 400, { error: `${menu.name} is for ${limits.min} to ${limits.max} guests.` });
      return send(res, 200, { quote: quote(menu, guests) });
    }
    if (rest === 'requests' && req.method === 'POST') {
      if (!requireJson(req, res)) return;
      if (!chef.services.dinner) return send(res, 400, { error: `${chef.name} isn\u2019t taking dinner bookings right now.` });
      const data = await body(req);
      const name = clean(data.name, 120), email = clean(data.email, 254), phone = clean(data.phone, 35);
      const eventDate = clean(data.eventDate, 10), menuId = clean(data.menuId, 40);
      const postalCode = clean(data.postalCode, 15), occasion = clean(data.occasion, 100);
      const dietaryNotes = clean(data.dietaryNotes, 1000), kitchenNotes = clean(data.kitchenNotes, 1000), message = clean(data.message, 1500);
      const guestCount = Number(data.guestCount);
      const menu = findMenu(chef, menuId);
      if (!name) return send(res, 400, { error: 'Enter your name.' });
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email address.' });
      if (!/^[-+()\d\s.]{7,35}$/.test(phone)) return send(res, 400, { error: 'Enter a phone number we can reach you at.' });
      if (!menu) return send(res, 400, { error: 'Choose a dinner.' });
      const limits = guestLimits(menu, chef.settings);
      if (!Number.isInteger(guestCount) || guestCount < limits.min || guestCount > limits.max) return send(res, 400, { error: `${menu.name} is for ${limits.min} to ${limits.max} guests.` });
      const dateCheck = checkDinnerDate(eventDate, chef.settings, day);
      if (!dateCheck.ok) return send(res, 400, { error: dateCheck.error });
      const taken = dateConflict(db, chef, eventDate);
      if (taken) return send(res, 409, { error: `${taken.message} Choose another date.` });
      if (!/^\d{5}(?:-\d{4})?$/.test(postalCode)) return send(res, 400, { error: 'Enter the 5-digit ZIP code where the dinner will be.' });
      const confirmed = Array.isArray(data.equipment) ? data.equipment.filter(e => typeof e === 'string') : [];
      if ((menu.requires || []).some(r => !confirmed.includes(r))) return send(res, 400, { error: `${menu.name} needs a working gas grill or pellet grill. Confirm you have one, or choose another dinner.` });
      const estimate = quote(menu, guestCount);
      const id = randomUUID();
      db.prepare(`INSERT INTO requests (id,chef_id,service,created_at,name,email,phone,event_date,guest_count,menu_id,occasion,postal_code,dietary_notes,kitchen_notes,message,grocery_delivery_date,equipment_confirmed,estimate_json)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, chef.id, 'dinner', new Date().toISOString(), name, email, phone, eventDate, guestCount, menuId, occasion, postalCode, dietaryNotes, kitchenNotes, message, dateCheck.groceryDelivery, (menu.requires || []).join(','), JSON.stringify(estimate));
      const saved = withMenu(chef, db.prepare('SELECT * FROM requests WHERE id=?').get(id));
      for (const msg of requestEmails(saved, mailer.config, chef)) {
        Promise.resolve().then(() => mailer.send(msg)).catch(err => console.error(`[email] Could not send "${msg.subject}" to ${msg.to}: ${err.message}`));
      }
      return send(res, 201, { id, status: 'new', groceryDelivery: dateCheck.groceryDelivery, estimate, message: 'Your request was received. Your date is not confirmed until the chef confirms it.' });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  async function handleDesk(chef, rest, req, res, url) {
    if (rest === 'requests' && req.method === 'GET') {
      return send(res, 200, { statuses: STATUSES, requests: db.prepare('SELECT * FROM requests WHERE chef_id = ? ORDER BY created_at DESC LIMIT 200').all(chef.id).map(r => withMenu(chef, r)) });
    }
    const match = rest.match(/^requests\/([a-f0-9-]{36})$/);
    if (match && req.method === 'PATCH') {
      if (!requireJson(req, res)) return;
      const current = db.prepare('SELECT status, event_date FROM requests WHERE id = ? AND chef_id = ?').get(match[1], chef.id);
      if (!current) return send(res, 404, { error: 'Request not found.' });
      const data = await body(req);
      const changes = {};
      if ('status' in data) {
        if (!STATUSES.includes(data.status)) return send(res, 400, { error: 'Invalid status.' });
        changes.status = data.status;
      }
      if ('adminNotes' in data) {
        if (typeof data.adminNotes !== 'string') return send(res, 400, { error: 'Notes must be text.' });
        changes.admin_notes = data.adminNotes.trim().slice(0, 4000);
      }
      if ('quoteAmount' in data) {
        const q = data.quoteAmount;
        if (q === null || q === '') changes.quote_amount = null;
        else if (typeof q === 'number' && Number.isFinite(q) && q >= 0 && q <= 100000) changes.quote_amount = Math.round(q * 100) / 100;
        else return send(res, 400, { error: 'Quote must be an amount between $0 and $100,000.' });
      }
      if ('confirmedTime' in data) {
        if (data.confirmedTime !== '' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.confirmedTime)) return send(res, 400, { error: 'Use a time like 18:30.' });
        changes.confirmed_time = data.confirmedTime;
      }
      if (changes.status === 'confirmed' && current.status !== 'confirmed') {
        const taken = dateConflict(db, chef, current.event_date, { excludeId: match[1] });
        if (taken) return send(res, 409, { error: `Can't confirm: ${taken.message} Unblock the date or close the other dinner first.` });
      }
      if (!Object.keys(changes).length) return send(res, 400, { error: 'Nothing to update.' });
      changes.updated_at = new Date().toISOString();
      const sets = Object.keys(changes).map(c => `${c}=?`).join(',');
      db.prepare(`UPDATE requests SET ${sets} WHERE id=? AND chef_id=?`).run(...Object.values(changes), match[1], chef.id);
      return send(res, 200, { request: withMenu(chef, db.prepare('SELECT * FROM requests WHERE id=?').get(match[1])) });
    }
    if (rest === 'calendar' && req.method === 'GET') {
      const from = url.searchParams.get('from') || today(chef), to = url.searchParams.get('to') || from;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return send(res, 400, { error: 'Use dates like 2026-12-01.' });
      return send(res, 200, { ...calendarRange(db, chef, from, to), settings: { maxDinnersPerDay: chef.settings.maxDinnersPerDay }, earliest: availability(db, chef, today(chef)).earliest });
    }
    if (rest === 'blocks' && req.method === 'POST') {
      if (!requireJson(req, res)) return;
      const result = addBlock(db, chef.id, await body(req));
      if (result.error) return send(res, result.clashes ? 409 : 400, { error: result.error });
      return send(res, 201, { block: result.block });
    }
    const blockMatch = rest.match(/^blocks\/([a-f0-9-]{36})$/);
    if (blockMatch && req.method === 'DELETE') {
      return removeBlock(db, chef.id, blockMatch[1]) ? send(res, 200, { removed: blockMatch[1] }) : send(res, 404, { error: 'Block not found.' });
    }
    if (rest === 'menus' && req.method === 'GET') {
      return send(res, 200, { menus: deskMenus(db, chef.id), limits: platform.limits.dinner, units: unitSuggestions, equipment });
    }
    const menuMatch = rest.match(/^menus\/([a-z0-9-]{1,60})(\/duplicate)?$/);
    if (menuMatch && req.method === 'PUT' && !menuMatch[2]) {
      if (!requireJson(req, res)) return;
      const result = saveMenu(db, chef.id, menuMatch[1], await body(req));
      return result.error ? send(res, result.status, { error: result.error }) : send(res, 200, result);
    }
    if (menuMatch && req.method === 'POST' && menuMatch[2]) {
      if (!requireJson(req, res)) return;
      const result = duplicateMenu(db, chef.id, menuMatch[1]);
      return result.error ? send(res, result.status, { error: result.error }) : send(res, 201, result);
    }
    if (rest === 'settings' && req.method === 'PUT') {
      if (!requireJson(req, res)) return;
      const result = saveSettings(db, chef, await body(req));
      if (result.error) return send(res, 400, { error: result.error });
      return send(res, 200, { chef: deskProfile(chefById(db, chef.id)) });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const serveFile = async (res, req, fileName) => {
    const filePath = resolve(publicRoot, '.' + decodeURIComponent(fileName));
    if (!filePath.startsWith(publicRoot + '/') || !mime[extname(filePath)]) return send(res, 404, { error: 'Not found.' });
    const file = await readFile(filePath);
    res.writeHead(200, { 'Content-Type': mime[extname(filePath)], 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'" });
    res.end(req.method === 'HEAD' ? undefined : file);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    try {
      if (path === '/api/health' && req.method === 'GET') return send(res, 200, { status: 'ok' });

      // Public booking pages and their data, one per chef.
      const pub = path.match(/^\/api\/c\/([a-z0-9-]{1,40})\/(.+)$/);
      if (pub) {
        const chef = chefBySlug(db, pub[1]);
        if (!chef) return send(res, 404, { error: 'That chef page doesn’t exist.' });
        return handlePublic(chef, pub[2], req, res, url);
      }

      // Chef sign-in.
      if (path === '/api/auth/login' && req.method === 'POST') {
        if (!requireJson(req, res)) return;
        const { email, password } = await body(req);
        const key = String(email || '').trim().toLowerCase();
        if (limiter.blocked(key)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes, then try again.' });
        const session = login(db, email, password);
        if (!session) { limiter.fail(key); return send(res, 401, { error: 'That email and password don’t match.' }); }
        limiter.reset(key);
        return send(res, 200, { chef: deskProfile(session.chef) }, { 'Set-Cookie': sessionCookie(session.token, session.maxAge) });
      }
      if (path === '/api/auth/logout' && req.method === 'POST') {
        logout(db, cookies(req)[COOKIE]);
        return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
      }
      if (path === '/api/auth/me' && req.method === 'GET') {
        const chef = requireChef(req, res);
        return chef && send(res, 200, { chef: deskProfile(chef) });
      }

      // The signed-in chef's desk.
      const desk = path.match(/^\/api\/desk\/(.+)$/);
      if (desk) {
        const chef = requireChef(req, res);
        return chef && handleDesk(chef, desk[1], req, res, url);
      }

      // Each chef's calendar subscription feed.
      const feed = path.match(/^\/calendar\/([a-z0-9-]{1,40})\.ics$/);
      if (feed && req.method === 'GET') {
        const chef = chefBySlug(db, feed[1]);
        if (!chef || !sameSecret(url.searchParams.get('key') || '', chef.feedKey)) return send(res, 404, { error: 'Not found.' });
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(calendarFeed(db, chef, { siteUrl }));
      }

      if (path.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });

      // Pages.
      if (/^\/c\/[a-z0-9-]{1,40}\/?$/.test(path)) {
        const chef = chefBySlug(db, path.split('/')[2]);
        if (!chef) return send(res, 404, { error: 'That chef page doesn’t exist.' });
        return serveFile(res, req, '/index.html');
      }
      if (path === '/') {
        const chef = firstChef(db);
        if (chef) { res.writeHead(302, { Location: `/c/${chef.slug}` }); return res.end(); }
        return send(res, 200, { message: 'No chefs yet. Create one with: npm run create-chef' });
      }
      if (path === '/desk' || path === '/admin') { res.writeHead(302, { Location: '/admin.html' }); return res.end(); }
      return serveFile(res, req, path);
    } catch (err) {
      if (err.code === 'ENOENT' || err.code === 'EISDIR') return send(res, 404, { error: 'Not found.' });
      if (err.message === 'Request is too large.' || err.message === 'Please submit a valid form.') return send(res, 400, { error: err.message });
      console.error('Request failed', err);
      send(res, 500, { error: 'Something went wrong. Please try again.' });
    }
  });
  server.on('close', () => db.close());
  server.db = db;
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve('server.js')) {
  const server = await createApp();
  server.listen(Number(process.env.PORT || 3000), () => {
    console.log(`DND running at http://localhost:${server.address().port}`);
    const { transport, testInbox, customerEmails } = emailConfig();
    console.log(`Email: ${transport}, ${testInbox ? `everything to test inbox ${testInbox}` : 'alerts to each chef'}, customer emails ${customerEmails}`);
  });
}
