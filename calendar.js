// The chef's calendar: dates the chef has blocked out, dates already booked,
// and the subscription feed that puts bookings on the chef's own calendar app.
import { randomUUID } from 'node:crypto';
import { addDays, bookingWindow, isIsoDate, findMenu, menuName } from './booking.js';

export function setupCalendar(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS blocks (
    id TEXT PRIMARY KEY, chef_id TEXT NOT NULL DEFAULT '', start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
  )`);
}

// Dinners that hold a date. Only confirmed dinners take the chef's time.
const confirmedOn = (db, chefId, date, excludeId = '') =>
  db.prepare("SELECT COUNT(*) AS n FROM requests WHERE chef_id = ? AND status = 'confirmed' AND event_date = ? AND id != ?").get(chefId, date, excludeId).n;

const blockOn = (db, chefId, date) =>
  db.prepare('SELECT * FROM blocks WHERE chef_id = ? AND start_date <= ? AND end_date >= ? LIMIT 1').get(chefId, date, date);

// Why a date can't take another dinner for this chef, or null if it can.
export function dateConflict(db, chef, date, { excludeId = '' } = {}) {
  const block = blockOn(db, chef.id, date);
  if (block) return { reason: 'blocked', message: `${chef.name} is not available on that date.`, block };
  if (confirmedOn(db, chef.id, date, excludeId) >= chef.settings.maxDinnersPerDay) return { reason: 'booked', message: `${chef.name} is already booked on that date.` };
  return null;
}

// Public view: which dates in the booking window are unavailable. No names or details.
export function availability(db, chef, today) {
  const settings = chef.settings;
  const { earliest, latest } = bookingWindow(settings, today);
  const unavailable = [];
  const blocks = db.prepare('SELECT start_date, end_date FROM blocks WHERE chef_id = ? AND end_date >= ? AND start_date <= ?').all(chef.id, earliest, latest);
  const booked = new Map(db.prepare("SELECT event_date, COUNT(*) AS n FROM requests WHERE chef_id = ? AND status = 'confirmed' AND event_date BETWEEN ? AND ? GROUP BY event_date").all(chef.id, earliest, latest).map(r => [r.event_date, r.n]));
  for (let d = earliest; d <= latest; d = addDays(d, 1)) {
    if (blocks.some(b => b.start_date <= d && b.end_date >= d) || (booked.get(d) || 0) >= settings.maxDinnersPerDay) unavailable.push(d);
  }
  return { earliest, latest, unavailable };
}

export function listBlocks(db, chefId, from = '0000-01-01', to = '9999-12-31') {
  return db.prepare('SELECT id, start_date, end_date, note, created_at FROM blocks WHERE chef_id = ? AND end_date >= ? AND start_date <= ? ORDER BY start_date').all(chefId, from, to);
}

// Adds a block. Refuses if it would cover a confirmed dinner, so nothing is double-booked by accident.
export function addBlock(db, chefId, { startDate, endDate, note } = {}) {
  endDate = endDate || startDate;
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) return { error: 'Choose the first and last day to block.' };
  if (endDate < startDate) return { error: 'The last day must be on or after the first day.' };
  if (addDays(startDate, 366) < endDate) return { error: 'Block a year or less at a time.' };
  const clashes = db.prepare("SELECT id, name, event_date FROM requests WHERE chef_id = ? AND status = 'confirmed' AND event_date BETWEEN ? AND ? ORDER BY event_date").all(chefId, startDate, endDate);
  if (clashes.length) return { error: `Those dates include a confirmed dinner: ${clashes.map(c => `${c.name} on ${c.event_date}`).join(', ')}. Move or close it first.`, clashes };
  const block = { id: randomUUID(), start_date: startDate, end_date: endDate, note: typeof note === 'string' ? note.trim().slice(0, 200) : '', created_at: new Date().toISOString() };
  db.prepare('INSERT INTO blocks (id, chef_id, start_date, end_date, note, created_at) VALUES (?,?,?,?,?,?)').run(block.id, chefId, block.start_date, block.end_date, block.note, block.created_at);
  return { block };
}

export const removeBlock = (db, chefId, id) => db.prepare('DELETE FROM blocks WHERE id = ? AND chef_id = ?').run(id, chefId).changes > 0;

// Everything for the admin calendar between two dates.
export function calendarRange(db, chef, from, to) {
  const requests = db.prepare(`SELECT id, name, event_date, grocery_delivery_date, confirmed_time, status, menu_id, guest_count
    FROM requests WHERE chef_id = ? AND status != 'closed' AND ((event_date BETWEEN ? AND ?) OR (grocery_delivery_date BETWEEN ? AND ?)) ORDER BY event_date`).all(chef.id, from, to, from, to);
  return { blocks: listBlocks(db, chef.id, from, to), requests: requests.map(r => ({ ...r, menu_name: menuName(chef, r.menu_id) })) };
}

// ----- iCalendar subscription feed -----

const esc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const compact = iso => iso.replace(/-/g, '');
function fold(line) {
  const out = [];
  let rest = Buffer.from(line, 'utf8');
  while (rest.length > 75) {
    let cut = out.length ? 74 : 75;
    while (cut > 0 && (rest[cut] & 0xc0) === 0x80) cut--; // never split a multi-byte character
    out.push((out.length ? ' ' : '') + rest.subarray(0, cut).toString('utf8'));
    rest = rest.subarray(cut);
  }
  out.push((out.length ? ' ' : '') + rest.toString('utf8'));
  return out.join('\r\n');
}
const stamp = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function addMinutesLocal(iso, hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const date = addDays(iso, Math.floor(total / 1440));
  const t = ((total % 1440) + 1440) % 1440;
  return `${compact(date)}T${String(Math.floor(t / 60)).padStart(2, '0')}${String(t % 60).padStart(2, '0')}00`;
}

export function calendarFeed(db, chef, { siteUrl = '', now = new Date() } = {}) {
  const rows = db.prepare("SELECT * FROM requests WHERE chef_id = ? AND status = 'confirmed' ORDER BY event_date").all(chef.id);
  const tz = chef.timeZone;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DND//Chef calendar//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(`DND bookings: ${chef.name}`)}`, `X-WR-TIMEZONE:${tz}`];
  const desk = siteUrl ? `${siteUrl}/admin.html` : '';
  for (const r of rows) {
    const menu = findMenu(chef, r.menu_id);
    const title = `${menuName(chef, r.menu_id)} for ${r.guest_count}`;
    const details = [
      `${r.name} · ${r.phone} · ${r.email}`, `ZIP ${r.postal_code}`,
      r.dietary_notes && `Dietary: ${r.dietary_notes}`, r.kitchen_notes && `Kitchen: ${r.kitchen_notes}`,
      r.admin_notes && `Notes: ${r.admin_notes}`, desk && `Request desk: ${desk}`
    ].filter(Boolean).join('\n');
    if (r.grocery_delivery_date) {
      lines.push('BEGIN:VEVENT', `UID:groceries-${r.id}@dnd`, `DTSTAMP:${stamp(now)}`,
        `DTSTART;VALUE=DATE:${compact(r.grocery_delivery_date)}`, `DTEND;VALUE=DATE:${compact(addDays(r.grocery_delivery_date, 1))}`,
        `SUMMARY:${esc(`Groceries arrive: ${r.name} (${title})`)}`,
        `DESCRIPTION:${esc(`Check with ${r.name.split(/\s+/)[0]} that the groceries arrived complete. Dinner is ${r.event_date}.\n\n${details}`)}`,
        'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    const dinner = ['BEGIN:VEVENT', `UID:dinner-${r.id}@dnd`, `DTSTAMP:${stamp(now)}`];
    if (r.confirmed_time) {
      const minutes = Math.round((menu?.chefHours ?? 3.5) * 60);
      dinner.push(`DTSTART;TZID=${tz}:${addMinutesLocal(r.event_date, r.confirmed_time, 0)}`, `DTEND;TZID=${tz}:${addMinutesLocal(r.event_date, r.confirmed_time, minutes)}`);
    } else {
      dinner.push(`DTSTART;VALUE=DATE:${compact(r.event_date)}`, `DTEND;VALUE=DATE:${compact(addDays(r.event_date, 1))}`);
    }
    dinner.push(`SUMMARY:${esc(`Dinner: ${r.name} (${title})`)}`, `LOCATION:${esc(`ZIP ${r.postal_code}`)}`, `DESCRIPTION:${esc(details)}`, 'END:VEVENT');
    lines.push(...dinner);
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
