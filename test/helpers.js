import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

export const TODAY = '2026-11-29';
export const LISA = { slug: 'lisa', name: 'Lisa', email: 'lisa@example.com', password: 'correct-horse-battery' };
export const MARCO = { slug: 'marco', name: 'Marco', email: 'marco@example.com', password: 'another-long-password' };
export const baseRequest = { name: 'Ana Ruiz', email: 'ana@example.com', phone: '480-555-0111', eventDate: '2026-12-12', guestCount: 2, menuId: 'amalfi-coast', postalCode: '85201' };
export const quietMailer = (config = { testInbox: '', customerEmails: 'off' }) => ({ config, async send() {} });

export async function startApp({ chefs = [LISA], mailer = quietMailer(), databasePath, signInAs = LISA } = {}) {
  const dir = databasePath ? null : await mkdtemp(join(tmpdir(), 'dnd-test-'));
  const server = await createApp({ databasePath: databasePath || join(dir, 'test.sqlite'), mailer, today: () => TODAY, siteUrl: 'https://dnd.example', seed: chefs });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function signIn(who = LISA) {
    const res = await fetch(`${url}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: who.email, password: who.password }) });
    if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
    return res.headers.get('set-cookie').split(';')[0];
  }
  const cookie = signInAs ? await signIn(signInAs) : '';
  const deskAs = c => (path, opts = {}) => fetch(`${url}/api/desk/${path}`, { ...opts, headers: { cookie: c, ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers } });
  const pubFor = slug => (path, opts = {}) => fetch(`${url}/api/c/${slug}/${path}`, { ...opts, headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...opts.headers } });
  const pub = pubFor(LISA.slug);
  const request = (over = {}, slug = LISA.slug) => pubFor(slug)('requests', { method: 'POST', body: JSON.stringify({ ...baseRequest, ...over }) });
  const json = async res => res.json();

  return {
    url, server, db: server.db, cookie, signIn, desk: deskAs(cookie), deskAs, pub, pubFor, request, json,
    patch: (id, b, d = deskAs(cookie)) => d(`requests/${id}`, { method: 'PATCH', body: JSON.stringify(b) }),
    close: async () => { await new Promise(resolve => server.close(resolve)); if (dir) await rm(dir, { recursive: true, force: true }); }
  };
}

export async function withApp(options, fn) {
  if (typeof options === 'function') { fn = options; options = {}; }
  const app = await startApp(options);
  try { await fn(app); } finally { await app.close(); }
}
