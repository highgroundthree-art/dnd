import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { withApp, startApp, LISA } from './helpers.js';

test('a request is stored and visible only to the signed-in chef', async () => {
  await withApp(async app => {
    const res = await app.request({ dietaryNotes: 'No peanuts' });
    assert.equal(res.status, 201);
    const { id, status } = await res.json();
    assert.equal(status, 'new');
    assert.equal((await fetch(`${app.url}/api/desk/requests`)).status, 401);
    const { requests, statuses } = await (await app.desk('requests')).json();
    assert.deepEqual(statuses, ['new', 'contacted', 'quoted', 'confirmed', 'closed']);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].id, id);
    assert.equal(requests[0].dietary_notes, 'No peanuts');
    assert.equal(requests[0].menu_name, 'Amalfi Coast');
    assert.equal((await app.request({ eventDate: '2020-01-01' })).status, 400);
  });
});

test('chefs can save notes, a quote, and a confirmed time', async () => {
  await withApp(async app => {
    const { id } = await (await app.request()).json();
    const res = await app.patch(id, { status: 'quoted', adminNotes: '  Called, wants dessert soufflé ', quoteAmount: 285.5, confirmedTime: '18:30' });
    assert.equal(res.status, 200);
    const { request } = await res.json();
    assert.equal(request.status, 'quoted');
    assert.equal(request.admin_notes, 'Called, wants dessert soufflé');
    assert.equal(request.quote_amount, 285.5);
    assert.equal(request.confirmed_time, '18:30');
    assert.ok(request.updated_at);
    const cleared = await (await app.patch(id, { quoteAmount: null })).json();
    assert.equal(cleared.request.quote_amount, null);
    assert.equal(cleared.request.status, 'quoted');
  });
});

test('bad desk updates are rejected without changing anything', async () => {
  await withApp(async app => {
    const { id } = await (await app.request()).json();
    for (const bad of [{ quoteAmount: -5 }, { quoteAmount: '200' }, { confirmedTime: '7pm' }, { status: 'paid' }, {}]) assert.equal((await app.patch(id, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await fetch(`${app.url}/api/desk/requests/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"status":"closed"}' })).status, 401);
    assert.equal((await app.desk(`requests/${id}`, { method: 'PATCH', body: '{"status":"closed"}', headers: { 'Content-Type': 'text/plain' } })).status, 415);
    const { requests } = await (await app.desk('requests')).json();
    assert.equal(requests[0].status, 'new');
    assert.equal(requests[0].quote_amount, null);
  });
});

test('a database from the single-chef build is upgraded and given to the first chef', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-old-'));
  const path = join(dir, 'old.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE requests (id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, event_date TEXT NOT NULL, guest_count INTEGER NOT NULL, menu_id TEXT NOT NULL, occasion TEXT NOT NULL, postal_code TEXT NOT NULL, dietary_notes TEXT NOT NULL, kitchen_notes TEXT NOT NULL, message TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new')`);
  old.prepare('INSERT INTO requests VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('11111111-1111-4111-8111-111111111111', '2026-11-20T10:00:00Z', 'Old Guest', 'old@example.com', '6025550100', '2026-12-31', 2, 'signature', '', '85001', '', '', '', 'contacted');
  old.exec(`CREATE TABLE blocks (id TEXT PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL)`);
  old.prepare('INSERT INTO blocks VALUES (?,?,?,?,?)').run('22222222-2222-4222-8222-222222222222', '2026-12-20', '2026-12-21', 'Trip', '2026-11-20T10:00:00Z');
  old.close();
  const app = await startApp({ databasePath: path });
  try {
    const { requests } = await (await app.desk('requests')).json();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].name, 'Old Guest');
    assert.equal(requests[0].status, 'contacted');
    assert.equal(requests[0].admin_notes, '');
    assert.equal(requests[0].menu_name, 'Signature dinner');
    const cal = await (await app.desk('calendar?from=2026-12-01&to=2026-12-31')).json();
    assert.equal(cal.blocks.length, 1);
  } finally { await app.close(); await rm(dir, { recursive: true, force: true }); }
});
