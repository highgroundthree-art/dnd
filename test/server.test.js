import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server.js';

test('a dinner request is stored and visible only to an authorized operator', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dnd-test-'));
  const server = await createApp({ databasePath: join(dir, 'test.sqlite'), adminToken: 'test-secret-long-enough' });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const date = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
    const payload = { name: 'Test Guest', email: 'guest@example.com', phone: '602-555-0100', eventDate: date, guestCount: 2, menuId: 'truffle-mushroom', postalCode: '85001', dietaryNotes: 'No peanuts' };
    const created = await fetch(`${base}/api/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    assert.equal(created.status, 201);
    const { id, status } = await created.json();
    assert.equal(status, 'new');
    assert.equal((await fetch(`${base}/api/admin/requests`)).status, 401);
    const auth = { Authorization: 'Bearer test-secret-long-enough' };
    const listed = await fetch(`${base}/api/admin/requests`, { headers: auth });
    assert.equal(listed.status, 200);
    const { requests } = await listed.json();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].id, id);
    assert.equal(requests[0].dietary_notes, 'No peanuts');
    const updated = await fetch(`${base}/api/admin/requests/${id}`, { method: 'PATCH', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'contacted' }) });
    assert.equal(updated.status, 200);
    const invalid = await fetch(`${base}/api/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, eventDate: '2020-01-01' }) });
    assert.equal(invalid.status, 400);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
