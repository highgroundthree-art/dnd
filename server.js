import http from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { randomUUID, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createMailer, requestEmails, emailConfig } from './mailer.js';
import { findMenu, menuName, guestLimits, quote, checkDinnerDate, publicCatalog, todayIn } from './booking.js';
import { bookingSettings } from './config/business.js';
import { setupCalendar, dateConflict, availability, addBlock, removeBlock, calendarRange, calendarFeed } from './calendar.js';
const emailConfigSummary = () => emailConfig();


const publicRoot = resolve('public');
const mime = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };

export async function createApp({ databasePath = 'data/dnd.sqlite', adminToken = process.env.ADMIN_TOKEN, mailer = createMailer(), settings = bookingSettings(), today = () => todayIn(), feedToken = process.env.CALENDAR_FEED_TOKEN, siteUrl = (process.env.SITE_URL || '').replace(/\/+$/, '') } = {}) {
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
    grocery_delivery_date: "TEXT NOT NULL DEFAULT ''", equipment_confirmed: "TEXT NOT NULL DEFAULT ''", estimate_json: "TEXT NOT NULL DEFAULT ''" };
  for (const [column, type] of Object.entries(added)) if (!existing.has(column)) db.exec(`ALTER TABLE requests ADD COLUMN ${column} ${type}`);
  setupCalendar(db);
  const statuses = ['new', 'contacted', 'quoted', 'confirmed', 'closed'];
  const withMenu = row => row && { ...row, menu_name: menuName(row.menu_id) };

  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(JSON.stringify(body));
  };
  const sameSecret = (given, secret) => {
    if (!secret) return false;
    const a = Buffer.from(given || ''), b = Buffer.from(secret);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const authorized = req => sameSecret(req.headers.authorization?.replace(/^Bearer /, '') || '', adminToken);
  // Returns true if the request may continue; otherwise sends the error.
  const requireAdmin = (req, res) => {
    if (!adminToken) { send(res, 503, { error: 'Admin access is not configured.' }); return false; }
    if (!authorized(req)) { send(res, 401, { error: 'Unauthorized.' }); return false; }
    return true;
  };
  const body = async req => {
    let raw = '';
    for await (const part of req) {
      raw += part;
      if (raw.length > 16_000) throw new Error('Request is too large.');
    }
    try { return JSON.parse(raw); } catch { throw new Error('Please submit a valid form.'); }
  };
  const clean = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/api/menus' && req.method === 'GET') return send(res, 200, publicCatalog(settings, today()));
      if (url.pathname === '/api/quote' && req.method === 'GET') {
        const menu = findMenu(url.searchParams.get('menu') || '');
        if (!menu) return send(res, 404, { error: 'Choose a dinner.' });
        const guests = Number(url.searchParams.get('guests') || 2);
        const limits = guestLimits(menu, settings);
        if (!Number.isInteger(guests) || guests < limits.min || guests > limits.max) return send(res, 400, { error: `${menu.name} is for ${limits.min} to ${limits.max} guests.` });
        return send(res, 200, { quote: quote(menu, guests) });
      }
      if (url.pathname === '/api/availability' && req.method === 'GET') return send(res, 200, availability(db, settings, today()));
      if (url.pathname === '/calendar.ics' && req.method === 'GET') {
        if (!feedToken || !sameSecret(url.searchParams.get('key') || '', feedToken)) return send(res, 404, { error: 'Not found.' });
        res.writeHead(200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(calendarFeed(db, { siteUrl }));
      }
      if (url.pathname === '/api/admin/calendar' && req.method === 'GET') {
        if (!requireAdmin(req, res)) return;
        const from = url.searchParams.get('from') || today(), to = url.searchParams.get('to') || from;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return send(res, 400, { error: 'Use dates like 2026-12-01.' });
        return send(res, 200, { ...calendarRange(db, from, to), settings: { maxDinnersPerDay: settings.maxDinnersPerDay }, feedConfigured: Boolean(feedToken) });
      }
      if (url.pathname === '/api/admin/blocks' && req.method === 'POST') {
        if (!requireAdmin(req, res)) return;
        const result = addBlock(db, await body(req));
        if (result.error) return send(res, result.clashes ? 409 : 400, { error: result.error });
        return send(res, 201, { block: result.block });
      }
      const blockMatch = url.pathname.match(/^\/api\/admin\/blocks\/([a-f0-9-]{36})$/);
      if (blockMatch && req.method === 'DELETE') {
        if (!requireAdmin(req, res)) return;
        return removeBlock(db, blockMatch[1]) ? send(res, 200, { removed: blockMatch[1] }) : send(res, 404, { error: 'Block not found.' });
      }
      if (url.pathname === '/api/health' && req.method === 'GET') return send(res, 200, { status: 'ok' });
      if (url.pathname === '/api/requests' && req.method === 'POST') {
        if (!req.headers['content-type']?.startsWith('application/json')) return send(res, 415, { error: 'Send the form as JSON.' });
        const data = await body(req);
        const name = clean(data.name, 120), email = clean(data.email, 254), phone = clean(data.phone, 35);
        const eventDate = clean(data.eventDate, 10), menuId = clean(data.menuId, 40);
        const postalCode = clean(data.postalCode, 15), occasion = clean(data.occasion, 100);
        const dietaryNotes = clean(data.dietaryNotes, 1000), kitchenNotes = clean(data.kitchenNotes, 1000), message = clean(data.message, 1500);
        const guestCount = Number(data.guestCount);
        const menu = findMenu(menuId);
        if (!name) return send(res, 400, { error: 'Enter your name.' });
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: 'Enter a valid email address.' });
        if (!/^[-+()\d\s.]{7,35}$/.test(phone)) return send(res, 400, { error: 'Enter a phone number we can reach you at.' });
        if (!menu) return send(res, 400, { error: 'Choose a dinner.' });
        const limits = guestLimits(menu, settings);
        if (!Number.isInteger(guestCount) || guestCount < limits.min || guestCount > limits.max) return send(res, 400, { error: `${menu.name} is for ${limits.min} to ${limits.max} guests.` });
        const dateCheck = checkDinnerDate(eventDate, settings, today());
        if (!dateCheck.ok) return send(res, 400, { error: dateCheck.error });
        const taken = dateConflict(db, eventDate, settings);
        if (taken) return send(res, 409, { error: `${taken.message} Choose another date.` });
        if (!/^\d{5}(?:-\d{4})?$/.test(postalCode)) return send(res, 400, { error: 'Enter the 5-digit ZIP code where the dinner will be.' });
        const confirmed = Array.isArray(data.equipment) ? data.equipment.filter(e => typeof e === 'string') : [];
        const missing = menu.requires.filter(r => !confirmed.includes(r));
        if (missing.length) return send(res, 400, { error: `${menu.name} needs a working gas grill or pellet grill. Confirm you have one, or choose another dinner.` });
        const estimate = quote(menu, guestCount);
        const id = randomUUID();
        db.prepare(`INSERT INTO requests (id,created_at,name,email,phone,event_date,guest_count,menu_id,occasion,postal_code,dietary_notes,kitchen_notes,message,grocery_delivery_date,equipment_confirmed,estimate_json)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, new Date().toISOString(), name, email, phone, eventDate, guestCount, menuId, occasion, postalCode, dietaryNotes, kitchenNotes, message, dateCheck.groceryDelivery, menu.requires.join(','), JSON.stringify(estimate));
        const saved = withMenu(db.prepare('SELECT * FROM requests WHERE id=?').get(id));
        for (const msg of requestEmails(saved, mailer.config)) {
          Promise.resolve().then(() => mailer.send(msg)).catch(err => console.error(`[email] Could not send "${msg.subject}" to ${msg.to}: ${err.message}`));
        }
        return send(res, 201, { id, status: 'new', groceryDelivery: dateCheck.groceryDelivery, estimate, message: 'Your request was received. Your date is not confirmed until the chef confirms it.' });
      }
      if (url.pathname === '/api/admin/requests' && req.method === 'GET') {
        if (!requireAdmin(req, res)) return;
        return send(res, 200, { statuses, requests: db.prepare('SELECT * FROM requests ORDER BY created_at DESC LIMIT 200').all().map(withMenu) });
      }
      const match = url.pathname.match(/^\/api\/admin\/requests\/([a-f0-9-]{36})$/);
      if (match && req.method === 'PATCH') {
        if (!requireAdmin(req, res)) return;
        const data = await body(req);
        const changes = {};
        if ('status' in data) {
          if (!statuses.includes(data.status)) return send(res, 400, { error: 'Invalid status.' });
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
        if (changes.status === 'confirmed') {
          const current = db.prepare('SELECT status, event_date FROM requests WHERE id=?').get(match[1]);
          if (current && current.status !== 'confirmed') {
            const taken = dateConflict(db, current.event_date, settings, { excludeId: match[1] });
            if (taken) return send(res, 409, { error: `Can't confirm: ${taken.message} Unblock the date or close the other dinner first.` });
          }
        }
        const columns = Object.keys(changes);
        if (!columns.length) return send(res, 400, { error: 'Nothing to update.' });
        changes.updated_at = new Date().toISOString();
        const sets = Object.keys(changes).map(c => `${c}=?`).join(',');
        const result = db.prepare(`UPDATE requests SET ${sets} WHERE id=?`).run(...Object.values(changes), match[1]);
        if (!result.changes) return send(res, 404, { error: 'Request not found.' });
        return send(res, 200, { request: withMenu(db.prepare('SELECT * FROM requests WHERE id=?').get(match[1])) });
      }
      if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed.' });
      const fileName = url.pathname === '/' ? '/index.html' : url.pathname;
      const filePath = resolve(publicRoot, '.' + decodeURIComponent(fileName));
      if (!filePath.startsWith(publicRoot + '/') || !mime[extname(filePath)]) return send(res, 404, { error: 'Not found.' });
      const file = await readFile(filePath);
      res.writeHead(200, { 'Content-Type': mime[extname(filePath)], 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; base-uri 'none'; form-action 'self'" });
      res.end(req.method === 'HEAD' ? undefined : file);
    } catch (err) {
      if (err.code === 'ENOENT') return send(res, 404, { error: 'Not found.' });
      if (err.message === 'Request is too large.' || err.message === 'Please submit a valid form.') return send(res, 400, { error: err.message });
      console.error('Request failed', err);
      send(res, 500, { error: 'Something went wrong. Please try again.' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve('server.js')) {
  const server = await createApp();
  server.listen(Number(process.env.PORT || 3000), () => {
    console.log(`DND running at http://localhost:${server.address().port}`);
    const { transport, ownerEmail, customerEmails } = emailConfigSummary();
    console.log(`Email: ${transport}, alerts to ${ownerEmail || '(not set)'}, customer emails ${customerEmails}`);
  });
}
