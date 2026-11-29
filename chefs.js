// Chef accounts: each chef has their own login, settings, menus, requests and calendar.
import { randomUUID, randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { chefDefaults } from './config/business.js';
import { applyPlatformLimits, platform } from './config/platform.js';
import { menus as starterMenus } from './config/menus.js';

const SESSION_DAYS = 14;

export function setupChefs(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS chefs (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, feed_key TEXT NOT NULL,
    profile_json TEXT NOT NULL DEFAULT '{}', settings_json TEXT NOT NULL DEFAULT '{}',
    services_json TEXT NOT NULL DEFAULT '{}', branding_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS chef_menus (
    id TEXT PRIMARY KEY, chef_id TEXT NOT NULL, service TEXT NOT NULL DEFAULT 'dinner',
    slug TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE (chef_id, slug)
  )`);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, chef_id TEXT NOT NULL, expires_at TEXT NOT NULL
  )`);
  // Older single-chef databases: tag existing rows with a chef.
  for (const table of ['requests', 'blocks']) {
    const cols = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name));
    if (cols.size && !cols.has('chef_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN chef_id TEXT NOT NULL DEFAULT ''`);
  }
}

// After a chef exists, give them any untagged rows from the single-chef era.
export function adoptOrphans(db) {
  const first = db.prepare('SELECT id FROM chefs ORDER BY created_at LIMIT 1').get();
  if (!first) return;
  db.prepare("UPDATE requests SET chef_id = ? WHERE chef_id = ''").run(first.id);
  db.prepare("UPDATE blocks SET chef_id = ? WHERE chef_id = ''").run(first.id);
}

// ----- Passwords -----

export function hashPassword(password) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`;
}

export function checkPassword(password, stored) {
  const [scheme, saltHex, hashHex] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

export const passwordProblem = p => typeof p !== 'string' || p.length < 10 ? 'Use a password of at least 10 characters.' : p.length > 200 ? 'That password is too long.' : null;

// ----- Chefs -----

const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

export function createChef(db, { name, email, password, slug, settings = {}, starterMenus: withMenus = true }) {
  name = String(name || '').trim().slice(0, 80);
  email = String(email || '').trim().toLowerCase();
  slug = slugify(slug || name);
  if (!name) return { error: 'Enter the chef’s name.' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter a valid email address.' };
  if (!slug) return { error: 'Choose a web address name using letters or numbers.' };
  const problem = passwordProblem(password);
  if (problem) return { error: problem };
  if (db.prepare('SELECT 1 FROM chefs WHERE slug = ?').get(slug)) return { error: `The address /c/${slug} is taken.` };
  if (db.prepare('SELECT 1 FROM chefs WHERE email = ?').get(email)) return { error: 'A chef with that email already exists.' };
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO chefs (id, slug, name, email, password_hash, feed_key, profile_json, settings_json, services_json, branding_json, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(id, slug, name, email, hashPassword(password), randomBytes(24).toString('hex'),
    JSON.stringify({ intro: chefDefaults.intro, timeZone: chefDefaults.timeZone }),
    JSON.stringify({ ...chefDefaults.booking, ...settings }), JSON.stringify(chefDefaults.services), JSON.stringify(chefDefaults.branding), now);
  if (withMenus) {
    const insert = db.prepare('INSERT INTO chef_menus (id, chef_id, service, slug, position, data_json, updated_at) VALUES (?,?,?,?,?,?,?)');
    starterMenus.forEach((m, i) => insert.run(randomUUID(), id, 'dinner', m.id, i, JSON.stringify(m), now));
  }
  adoptOrphans(db);
  return { chef: chefById(db, id) };
}

const parse = (s, fallback) => { try { return { ...fallback, ...JSON.parse(s || '{}') }; } catch { return { ...fallback }; } };

// Everything the rest of the app needs to know about one chef.
function hydrate(db, row) {
  if (!row) return null;
  const profile = parse(row.profile_json, { intro: chefDefaults.intro, timeZone: chefDefaults.timeZone, serviceArea: '' });
  const services = parse(row.services_json, chefDefaults.services);
  for (const key of Object.keys(services)) if (!platform.services[key]?.live) services[key] = false;
  const menus = db.prepare("SELECT data_json FROM chef_menus WHERE chef_id = ? AND active = 1 AND service = 'dinner' ORDER BY position").all(row.id)
    .map(r => JSON.parse(r.data_json));
  return {
    id: row.id, slug: row.slug, name: row.name, email: row.email, feedKey: row.feed_key, status: row.status,
    intro: profile.intro, timeZone: profile.timeZone, serviceArea: profile.serviceArea || '',
    settings: applyPlatformLimits(parse(row.settings_json, chefDefaults.booking)),
    services, branding: parse(row.branding_json, chefDefaults.branding), menus
  };
}

export const chefById = (db, id) => hydrate(db, db.prepare("SELECT * FROM chefs WHERE id = ?").get(id));
export const chefBySlug = (db, slug) => hydrate(db, db.prepare("SELECT * FROM chefs WHERE slug = ? AND status = 'active'").get(String(slug).toLowerCase()));
export const firstChef = db => hydrate(db, db.prepare("SELECT * FROM chefs WHERE status = 'active' ORDER BY created_at LIMIT 1").get());

// ----- Sessions -----

const hashToken = t => createHash('sha256').update(t).digest('hex');

export function login(db, email, password) {
  const row = db.prepare("SELECT * FROM chefs WHERE email = ? AND status = 'active'").get(String(email || '').trim().toLowerCase());
  // Check a password even when the email is unknown, so timing doesn't reveal which emails exist.
  const ok = checkPassword(password || '', row?.password_hash || hashPassword('placeholder-password'));
  if (!row || !ok) return null;
  const token = randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(new Date().toISOString());
  db.prepare('INSERT INTO sessions (token_hash, chef_id, expires_at) VALUES (?,?,?)').run(hashToken(token), row.id, expires);
  return { token, maxAge: SESSION_DAYS * 86400, chef: hydrate(db, row) };
}

export function chefForSession(db, token) {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const s = db.prepare('SELECT chef_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(hashToken(token), new Date().toISOString());
  return s ? chefById(db, s.chef_id) : null;
}

export const logout = (db, token) => { if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token)); };

// Simple in-memory brake on repeated wrong passwords.
export function loginLimiter({ max = 8, windowMs = 15 * 60000 } = {}) {
  const tries = new Map();
  return {
    blocked(key) { const t = tries.get(key); if (!t) return false; if (Date.now() - t.first > windowMs) { tries.delete(key); return false; } return t.count >= max; },
    fail(key) { const t = tries.get(key); if (!t || Date.now() - t.first > windowMs) tries.set(key, { count: 1, first: Date.now() }); else t.count++; },
    reset(key) { tries.delete(key); }
  };
}
