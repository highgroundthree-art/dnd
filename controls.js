// What a chef can change from the desk: menus and prices, booking settings, services and branding.
// Everything is checked against the platform limits before it is saved.
const randomUUID = () => crypto.randomUUID();
import { platform } from './config/platform.js';
import { equipment } from './config/menus.js';
import { chefDefaults } from './config/business.js';

const L = platform.limits.dinner;
const UNITS = ['oz', 'lb', 'cup', 'tbsp', 'tsp', 'g', 'each', 'bunch', 'head', 'pint', 'package', 'bag', 'jar', 'bottle', 'can', 'loaf', 'ears', 'cloves', 'slices', 'steaks'];
export const ACCENTS = Object.freeze(['#d69c73', '#c8a24a', '#9fb07c', '#7fa7b5', '#c58a9c', '#b9a9d6']);

const str = (v, max) => typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, max) : '';
const money = (v, { min, max }, label) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return { error: `Enter ${label} as a dollar amount.` };
  if (n < min || n > max) return { error: `${label[0].toUpperCase()}${label.slice(1)} must be between $${min} and $${max.toLocaleString('en-US')}.` };
  return { value: Math.round(n * 100) / 100 };
};
const int = (v, min, max, label) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) return { error: `${label} must be a whole number from ${min} to ${max}.` };
  return { value: n };
};

// Checks a menu sent from the desk. Returns { menu } or { error }.
export function validateMenu(input, id) {
  if (!input || typeof input !== 'object') return { error: 'Send the menu as a form.' };
  const name = str(input.name, 60);
  if (!name) return { error: 'Give the menu a name.' };
  const courses = Array.isArray(input.courses) ? input.courses.map(c => ({ course: str(c?.course, 30), dish: str(c?.dish, 80), detail: str(c?.detail, 240) })).filter(c => c.dish) : [];
  if (!courses.length) return { error: 'Add at least one course with a dish name.' };
  if (courses.length > L.maxCourses) return { error: `A dinner can have up to ${L.maxCourses} courses.` };
  for (const c of courses) if (!c.course) c.course = 'Course';

  const fee = money(input.pricing?.chefFeeForTwo, L.chefFeeForTwo, 'the chef fee for two');
  if (fee.error) return fee;
  const extra = money(input.pricing?.perExtraGuest, L.perExtraGuest, 'the price per extra guest');
  if (extra.error) return extra;
  const low = money(input.groceryEstimateForTwo?.low, { min: 0, max: 2000 }, 'the low grocery estimate');
  if (low.error) return low;
  const high = money(input.groceryEstimateForTwo?.high, { min: 0, max: 2000 }, 'the high grocery estimate');
  if (high.error) return high;
  if (high.value < low.value) return { error: 'The high grocery estimate must be at least the low estimate.' };

  const minGuests = int(input.minGuests ?? 2, L.minGuests, L.maxGuests, 'Fewest guests');
  if (minGuests.error) return minGuests;
  const maxGuests = int(input.maxGuests ?? 8, minGuests.value, L.maxGuests, 'Most guests');
  if (maxGuests.error) return { error: `Most guests must be a whole number from ${minGuests.value} to ${L.maxGuests}.` };

  const raw = Array.isArray(input.ingredients) ? input.ingredients : [];
  if (raw.length > 60) return { error: 'A menu can list up to 60 ingredients.' };
  const ingredients = [];
  for (const i of raw) {
    const item = str(i?.item, 80);
    if (!item) continue;
    const qty = Number(i.qty);
    if (!Number.isFinite(qty) || qty <= 0 || qty > 1000) return { error: `Enter a quantity for ${item}.` };
    const unit = str(i.unit, 30) || 'each';
    const ing = { item, qty: Math.round(qty * 100) / 100, unit, suppliedBy: i.suppliedBy === 'chef' ? 'chef' : 'customer' };
    if (ing.suppliedBy === 'chef') {
      const price = money(i.chefPrice, L.chefSupplyPrice, `the price for ${item}`);
      if (price.error) return price;
      ing.chefPrice = price.value;
      const note = str(i.note, 140);
      if (note) ing.note = note;
    } else {
      if (i.pantry) ing.pantry = true;
      const note = str(i.note, 140);
      if (note) ing.note = note;
    }
    ingredients.push(ing);
  }
  if (!ingredients.some(i => i.suppliedBy === 'customer')) return { error: 'List at least one grocery the customer buys.' };

  const requires = Array.isArray(input.requires) ? [...new Set(input.requires.filter(r => equipment[r]))] : [];
  const contains = Array.isArray(input.contains) ? input.contains.map(a => str(a, 30).toLowerCase()).filter(Boolean).slice(0, 14) : [];
  return {
    menu: {
      id, name, cuisine: str(input.cuisine, 40), tagline: str(input.tagline, 120), courses, contains,
      ...(Array.isArray(input.mayContain) && input.mayContain.length ? { mayContain: input.mayContain.map(a => str(a, 30)).filter(Boolean).slice(0, 8) } : {}),
      ...(str(input.mayContainNote, 200) ? { mayContainNote: str(input.mayContainNote, 200) } : {}),
      pricing: { chefFeeForTwo: fee.value, perExtraGuest: extra.value },
      groceryEstimateForTwo: { low: low.value, high: high.value },
      chefHours: Math.min(8, Math.max(1, Number(input.chefHours) || 3.5)),
      minGuests: minGuests.value, maxGuests: maxGuests.value,
      requires, ingredients
    }
  };
}

// All of a chef's menus for the desk, including hidden ones.
export function deskMenus(db, chefId) {
  return db.prepare("SELECT slug, active, position, data_json, updated_at FROM chef_menus WHERE chef_id = ? AND service = 'dinner' ORDER BY position").all(chefId)
    .map(r => ({ ...JSON.parse(r.data_json), id: r.slug, active: Boolean(r.active), updatedAt: r.updated_at }));
}

export function saveMenu(db, chefId, slug, input) {
  const row = db.prepare('SELECT id FROM chef_menus WHERE chef_id = ? AND slug = ?').get(chefId, slug);
  if (!row) return { status: 404, error: 'Menu not found.' };
  const result = validateMenu(input, slug);
  if (result.error) return { status: 400, error: result.error };
  const active = input.active === false ? 0 : 1;
  if (!active && db.prepare("SELECT COUNT(*) AS n FROM chef_menus WHERE chef_id = ? AND active = 1 AND slug != ?").get(chefId, slug).n === 0) {
    return { status: 400, error: 'Keep at least one menu showing on your page.' };
  }
  db.prepare('UPDATE chef_menus SET data_json = ?, active = ?, updated_at = ? WHERE id = ?').run(JSON.stringify(result.menu), active, new Date().toISOString(), row.id);
  return { menu: { ...result.menu, active: Boolean(active) } };
}

export function duplicateMenu(db, chefId, slug) {
  const row = db.prepare('SELECT data_json FROM chef_menus WHERE chef_id = ? AND slug = ?').get(chefId, slug);
  if (!row) return { status: 404, error: 'Menu not found.' };
  if (db.prepare('SELECT COUNT(*) AS n FROM chef_menus WHERE chef_id = ?').get(chefId).n >= 24) return { status: 400, error: 'You can have up to 24 menus.' };
  const data = JSON.parse(row.data_json);
  let n = 2, newSlug;
  do { newSlug = `${slug.replace(/-\d+$/, '')}-${n++}`; } while (db.prepare('SELECT 1 FROM chef_menus WHERE chef_id = ? AND slug = ?').get(chefId, newSlug));
  const copy = { ...data, id: newSlug, name: `${data.name} (copy)`.slice(0, 60) };
  const position = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM chef_menus WHERE chef_id = ?').get(chefId).p;
  // Copies start hidden so the chef can finish them before customers see them.
  db.prepare("INSERT INTO chef_menus (id, chef_id, service, slug, position, active, data_json, updated_at) VALUES (?,?,'dinner',?,?,0,?,?)")
    .run(randomUUID(), chefId, newSlug, position, JSON.stringify(copy), new Date().toISOString());
  return { menu: { ...copy, active: false } };
}

// Booking settings, services and branding.
export function saveSettings(db, chef, input = {}) {
  const b = platform.limits.booking;
  const s = input.booking || {};
  const checks = [
    ['windowDays', int(s.windowDays, 7, b.maxWindowDays, 'How far ahead customers can book (days)')],
    ['minLeadDays', int(s.minLeadDays, b.minLeadDays, 60, 'The soonest a dinner can be booked (days)')],
    ['maxDinnersPerDay', int(s.maxDinnersPerDay, 1, L.maxDinnersPerDay, 'Dinners per day')],
    ['minGuests', int(s.minGuests, L.minGuests, L.maxGuests, 'Fewest guests')],
    ['maxGuests', int(s.maxGuests, L.minGuests, L.maxGuests, 'Most guests')]
  ];
  const booking = { deliveryDaysBeforeDinner: chefDefaults.booking.deliveryDaysBeforeDinner };
  for (const [key, r] of checks) { if (r.error) return { error: r.error }; booking[key] = r.value; }
  if (booking.maxGuests < booking.minGuests) return { error: 'Most guests must be at least the fewest guests.' };
  if (booking.minLeadDays >= booking.windowDays) return { error: 'The booking window must be longer than the soonest booking.' };

  const services = {};
  for (const key of Object.keys(platform.services)) services[key] = Boolean(input.services?.[key]) && platform.services[key].live;
  if (!Object.values(services).some(Boolean)) return { error: 'Keep at least one service turned on, or customers can’t book you.' };

  const tagline = str(input.branding?.tagline, 70) || chefDefaults.branding.tagline;
  const accent = ACCENTS.includes(input.branding?.accent) ? input.branding.accent : chefDefaults.branding.accent;
  const intro = str(input.intro, 280) || chefDefaults.intro;
  const area = str(input.serviceArea, 80);

  const profile = JSON.parse(db.prepare('SELECT profile_json FROM chefs WHERE id = ?').get(chef.id).profile_json || '{}');
  db.prepare('UPDATE chefs SET settings_json = ?, services_json = ?, branding_json = ?, profile_json = ? WHERE id = ?').run(
    JSON.stringify(booking), JSON.stringify(services), JSON.stringify({ accent, tagline }), JSON.stringify({ ...profile, intro, serviceArea: area }), chef.id);
  return { ok: true };
}

export const unitSuggestions = UNITS;
