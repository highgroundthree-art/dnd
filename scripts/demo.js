// Starts a demo of the platform with Chef Lisa set up and sample bookings.
// Usage: npm run demo        (starts fresh every time; uses data/demo.sqlite, not real data)
import { rm } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { createApp } from '../server.js';

const PORT = Number(process.env.PORT || 3000);
const DB = 'data/demo.sqlite';
const LISA = { slug: 'lisa', name: 'Lisa', email: 'lisa@dnd.demo', password: 'lisa-date-night' };

await rm(DB, { force: true });
const quietMailer = { config: { testInbox: '', customerEmails: 'off' }, async send() {} };
const server = await createApp({ databasePath: DB, seed: [LISA], mailer: quietMailer });

server.listen(PORT, async () => {
  const base = `http://127.0.0.1:${PORT}`;
  const day = n => { const t = new Date(); t.setDate(t.getDate() + n); return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix' }).format(t); };
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: LISA.email, password: LISA.password }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const desk = (path, method, body) => fetch(`${base}/api/desk/${path}`, { method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());

  await desk('settings', 'PUT', {
    booking: { windowDays: 45, minLeadDays: 5, maxDinnersPerDay: 1, minGuests: 2, maxGuests: 8 },
    services: { dinner: true },
    branding: { tagline: 'Stay in. Let me cook for you.', accent: '#d69c73' },
    intro: 'I cook restaurant-quality dinners in your kitchen, serve them course by course, and leave the kitchen cleaner than I found it.',
    serviceArea: 'Mesa, Gilbert, Chandler and Tempe'
  });

  const book = b => fetch(`${base}/api/c/lisa/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '480-555-0142', postalCode: '85201', guestCount: 2, ...b }) }).then(r => r.json());
  const a = await book({ name: 'Ana and Marco Ruiz', email: 'ana@example.com', menuId: 'oaxacan-evening', eventDate: day(6), occasion: 'Tenth anniversary', dietaryNotes: 'Marco is allergic to shellfish.', message: 'We honeymooned in Oaxaca. Anything that takes us back.' });
  const d = await book({ name: 'Dana Whitfield', email: 'dana@example.com', menuId: 'steakhouse', eventDate: day(9), occasion: 'His birthday', equipment: ['grill'], kitchenNotes: 'Pellet grill on the patio.' });
  await book({ name: 'Jordan Price', email: 'jordan@example.com', menuId: 'truffle-mushroom', eventDate: day(13), guestCount: 4, occasion: 'Double date', dietaryNotes: 'One vegetarian guest.' });
  const l = await book({ name: 'Lena Okafor', email: 'lena@example.com', menuId: 'amalfi-coast', eventDate: day(20), occasion: 'Proposal', message: 'Please text me, not my partner. It’s a surprise!' });
  await book({ name: 'Sam Chen', email: 'sam@example.com', menuId: 'amalfi-coast', eventDate: day(27), dietaryNotes: 'Gluten-free, please.' });

  await desk(`requests/${a.id}`, 'PATCH', { status: 'confirmed', confirmedTime: '17:00', quoteAmount: 192, adminNotes: 'Called Sunday. Mole from the Oaxacan market on Main St. No shellfish anywhere in the kitchen.' });
  await desk(`requests/${d.id}`, 'PATCH', { status: 'confirmed', confirmedTime: '17:30' });
  await desk(`requests/${l.id}`, 'PATCH', { status: 'contacted', adminNotes: 'Texted Lena. Wants a ring moment between risotto and the cod.' });
  await desk('blocks', 'POST', { startDate: day(15), endDate: day(17), note: 'Culinary competition' });

  const lan = Object.values(networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address;
  console.log(`
  DND demo is running.

  Lisa's booking page:   http://localhost:${PORT}/c/lisa
  Lisa's chef desk:      http://localhost:${PORT}/admin.html
     Sign in as          ${LISA.email}
     Password            ${LISA.password}
${lan ? `
  On a phone on the same Wi-Fi:
     http://${lan}:${PORT}/c/lisa
     http://${lan}:${PORT}/admin.html
` : ''}
  This is demo data only. Press Ctrl+C to stop.
`);
});
