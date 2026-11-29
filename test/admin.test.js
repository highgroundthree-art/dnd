import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../server.js';

const token = 'test-secret-long-enough';
const auth = { Authorization: `Bearer ${token}` };
const json = { 'Content-Type': 'application/json' };

async function start(databasePath) {
  const server = await createApp({ databasePath, adminToken: token });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

async function submit(base) {
  const date = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
  const res = await fetch(`${base}/api/requests`, { method: 'POST', headers: json, body: JSON.stringify({ name: 'Ana Ruiz', email: 'ana@example.com', phone: '480-555-0111', eventDate: date, guestCount: 2, menuId: 'celebration', postalCode: '85201' }) });
  return (await res.json()).id;
}

test('operators can save notes, a quote, and a confirmed time', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-admin-'));
  const { server, base } = await start(join(dir, 'a.sqlite'));
  try {
    const id = await submit(base);
    const { requests, statuses } = await (await fetch(`${base}/api/admin/requests`, { headers: auth })).json();
    assert.deepEqual(statuses, ['new', 'contacted', 'quoted', 'confirmed', 'closed']);
    assert.equal(requests[0].menu_name, 'A little more to celebrate');
    assert.equal(requests[0].admin_notes, '');

    const res = await fetch(`${base}/api/admin/requests/${id}`, { method: 'PATCH', headers: { ...auth, ...json }, body: JSON.stringify({ status: 'quoted', adminNotes: '  Called, wants dessert soufflé ', quoteAmount: 285.5, confirmedTime: '18:30' }) });
    assert.equal(res.status, 200);
    const { request } = await res.json();
    assert.equal(request.status, 'quoted');
    assert.equal(request.admin_notes, 'Called, wants dessert soufflé');
    assert.equal(request.quote_amount, 285.5);
    assert.equal(request.confirmed_time, '18:30');
    assert.ok(request.updated_at);

    const cleared = await (await fetch(`${base}/api/admin/requests/${id}`, { method: 'PATCH', headers: { ...auth, ...json }, body: JSON.stringify({ quoteAmount: null }) })).json();
    assert.equal(cleared.request.quote_amount, null);
    assert.equal(cleared.request.status, 'quoted');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('bad admin updates are rejected without changing anything', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-admin-'));
  const { server, base } = await start(join(dir, 'b.sqlite'));
  try {
    const id = await submit(base);
    const patch = body => fetch(`${base}/api/admin/requests/${id}`, { method: 'PATCH', headers: { ...auth, ...json }, body: JSON.stringify(body) });
    assert.equal((await patch({ quoteAmount: -5 })).status, 400);
    assert.equal((await patch({ quoteAmount: '200' })).status, 400);
    assert.equal((await patch({ confirmedTime: '7pm' })).status, 400);
    assert.equal((await patch({ status: 'paid' })).status, 400);
    assert.equal((await patch({})).status, 400);
    assert.equal((await fetch(`${base}/api/admin/requests/${id}`, { method: 'PATCH', headers: json, body: '{"status":"closed"}' })).status, 401);
    const { requests } = await (await fetch(`${base}/api/admin/requests`, { headers: auth })).json();
    assert.equal(requests[0].status, 'new');
    assert.equal(requests[0].quote_amount, null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});

test('a database from the first build is upgraded without losing requests', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-admin-'));
  const path = join(dir, 'old.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE requests (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, event_date TEXT NOT NULL, guest_count INTEGER NOT NULL, menu_id TEXT NOT NULL, occasion TEXT NOT NULL, postal_code TEXT NOT NULL, dietary_notes TEXT NOT NULL, kitchen_notes TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new')`);
  old.prepare('INSERT INTO requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('11111111-1111-4111-8111-111111111111', '2026-11-20T10:00:00Z', 'Old Guest', 'old@example.com', '6025550100', '2026-12-31', 2, 'signature', '', '85001', '', '', '', 'contacted');
  old.close();
  const { server, base } = await start(path);
  try {
    const { requests } = await (await fetch(`${base}/api/admin/requests`, { headers: auth })).json();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].name, 'Old Guest');
    assert.equal(requests[0].status, 'contacted');
    assert.equal(requests[0].admin_notes, '');
    assert.equal(requests[0].menu_name, 'Signature dinner');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
