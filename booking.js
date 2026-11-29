// Pricing and booking-date rules. Everything that quotes a price or a date uses these,
// so the website, the booking flow and the dinner guide always agree.
import { menus as starterMenus, equipment, legacyMenuNames } from './config/menus.js';
import { chefDefaults, bookingSettings } from './config/business.js';
import { platform } from './config/platform.js';

const cents = n => Math.round(n * 100) / 100;
const roundTo5 = n => Math.round(n / 5) * 5;

// A chef's menu by its id. Menus live with each chef (see chefs.js).
export const findMenu = (chef, id) => chef?.menus?.find(m => m.id === id);
export const menuName = (chef, id) => findMenu(chef, id)?.name || starterMenus.find(m => m.id === id)?.name || legacyMenuNames[id] || id;
// The sample menus every new chef starts with.
export const starterMenu = id => starterMenus.find(m => m.id === id);

// Guest limits for a menu: the menu's own, inside the chef's, inside the platform's.
export function guestLimits(menu, settings = bookingSettings()) {
  const cap = platform.limits.dinner;
  const min = Math.max(cap.minGuests, menu.minGuests ?? settings.minGuests);
  const max = Math.min(cap.maxGuests, menu.maxGuests ?? settings.maxGuests);
  return { min, max: Math.max(min, max) };
}

// What the customer pays and roughly what groceries will cost.
export function quote(menu, guests) {
  const factor = guests / 2;
  const chefFee = menu.pricing.chefFeeForTwo + Math.max(0, guests - 2) * menu.pricing.perExtraGuest;
  const chefSupplies = menu.ingredients.filter(i => i.suppliedBy === 'chef').map(i => ({ item: i.item, price: cents(i.chefPrice * factor) }));
  const chefSuppliesTotal = cents(chefSupplies.reduce((sum, s) => sum + s.price, 0));
  const groceries = { low: roundTo5(menu.groceryEstimateForTwo.low * factor), high: roundTo5(menu.groceryEstimateForTwo.high * factor) };
  const dueToBusiness = cents(chefFee + chefSuppliesTotal);
  return {
    menuId: menu.id,
    guests,
    chefFee,
    chefSupplies,
    chefSuppliesTotal,
    dueToBusiness,
    groceryEstimate: groceries,
    totalEstimate: { low: roundTo5(dueToBusiness + groceries.low), high: roundTo5(dueToBusiness + groceries.high) },
    perPersonEstimate: { low: roundTo5((dueToBusiness + groceries.low) / guests), high: roundTo5((dueToBusiness + groceries.high) / guests) }
  };
}

// The customer's grocery list, scaled to the guest count.
export function groceryList(menu, guests) {
  const factor = guests / 2;
  // Measured units can be fractional (1.5 lb); countable ones (heads, bunches, jars) round up to whole items.
  const measured = new Set(['oz', 'lb', 'cup', 'tbsp', 'tsp', 'g']);
  const scale = (qty, unit) => {
    const v = qty * factor;
    if (!measured.has(unit)) return Math.ceil(v - 1e-9);
    return v >= 3 ? Math.ceil(v - 1e-9) : Math.ceil(v * 4 - 1e-9) / 4;
  };
  return menu.ingredients
    .filter(i => i.suppliedBy === 'customer')
    .map(i => ({ item: i.item, qty: scale(i.qty, i.unit), unit: i.unit, pantry: Boolean(i.pantry), ...(i.note ? { note: i.note } : {}) }));
}

// ----- Dates (all as YYYY-MM-DD strings in the business time zone) -----

export const todayIn = (timeZone = chefDefaults.timeZone, now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

export function addDays(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export const isIsoDate = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && addDays(v, 0) === v;

// Earliest and latest dinner dates customers may book today.
export function bookingWindow(settings = bookingSettings(), today = todayIn()) {
  const lead = Math.max(settings.minLeadDays, settings.deliveryDaysBeforeDinner + 1);
  return { earliest: addDays(today, lead), latest: addDays(today, settings.windowDays) };
}

// Groceries arrive this date; it is the trigger on the chef's calendar.
export const groceryDeliveryDate = (dinnerDate, settings = bookingSettings()) => addDays(dinnerDate, -settings.deliveryDaysBeforeDinner);

export function checkDinnerDate(dinnerDate, settings = bookingSettings(), today = todayIn()) {
  if (!isIsoDate(dinnerDate)) return { ok: false, error: 'Choose a dinner date.' };
  const { earliest, latest } = bookingWindow(settings, today);
  if (dinnerDate < earliest) return { ok: false, error: `The soonest available dinner date is ${earliest}, so there is time to deliver your groceries.` };
  if (dinnerDate > latest) return { ok: false, error: `Dinners can be booked up to ${settings.windowDays} days ahead, through ${latest}.` };
  return { ok: true, groceryDelivery: groceryDeliveryDate(dinnerDate, settings) };
}

// What a chef's public booking page needs: menus without internal notes, plus booking rules.
export function publicCatalog(chef, today = todayIn(chef.timeZone)) {
  const settings = chef.settings;
  return {
    chef: { slug: chef.slug, name: chef.name, intro: chef.intro, serviceArea: chef.serviceArea || '' },
    branding: chef.branding,
    services: Object.fromEntries(Object.entries(chef.services).filter(([, on]) => on).map(([k]) => [k, platform.services[k].label])),
    booking: { ...bookingWindow(settings, today), windowDays: settings.windowDays, deliveryDaysBeforeDinner: settings.deliveryDaysBeforeDinner },
    menus: (chef.services.dinner ? chef.menus : []).map(m => ({
      id: m.id, name: m.name, cuisine: m.cuisine, tagline: m.tagline, courses: m.courses,
      contains: m.contains, mayContain: m.mayContain || [], mayContainNote: m.mayContainNote || '',
      guests: guestLimits(m, settings),
      requires: (m.requires || []).map(id => ({ id, ...equipment[id] })),
      quoteForTwo: quote(m, 2),
      groceryListForTwo: groceryList(m, 2),
      chefBrings: m.ingredients.filter(i => i.suppliedBy === 'chef').map(i => ({ item: i.item, note: i.note }))
    }))
  };
}
