// Owner settings. This is the file a new owner edits to make the business their own.
// Secrets (API keys, the admin token) never go here; they belong in .env.

export const business = Object.freeze({
  name: 'Date Night Dinners',
  timeZone: 'America/Phoenix',

  chef: Object.freeze({
    name: 'Lisa',
    // A short line shown on the site. Edit freely.
    intro: 'Lisa cooks restaurant-quality dinners in your kitchen, then leaves it clean.'
  }),

  booking: Object.freeze({
    // How far ahead customers may book a dinner ("calendar projection").
    // 30 = no dinner more than about a month out. Set 180 to allow six months.
    windowDays: 30,

    // The soonest a dinner can be booked, in days from today. Must leave time to
    // order groceries and have them arrive deliveryDaysBeforeDinner days early.
    minLeadDays: 5,

    // Groceries arrive this many days before dinner. The grocery delivery date is
    // what goes on the chef's calendar; dinner is this many days later.
    deliveryDaysBeforeDinner: 2,

    // How many dinners the chef takes on one day. Confirmed dinners count toward it.
    maxDinnersPerDay: 1,

    // Guest limits apply to every menu unless a menu sets its own.
    minGuests: 2,
    maxGuests: 8
  })
});

// Lets one setting be overridden from .env without editing this file
// (useful for testing). Example: BOOKING_WINDOW_DAYS=180
export function bookingSettings(env = process.env) {
  const num = (value, fallback, min, max) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  const b = business.booking;
  return {
    windowDays: num(env.BOOKING_WINDOW_DAYS, b.windowDays, 1, 730),
    minLeadDays: num(env.BOOKING_MIN_LEAD_DAYS, b.minLeadDays, 0, 60),
    deliveryDaysBeforeDinner: b.deliveryDaysBeforeDinner,
    maxDinnersPerDay: num(env.MAX_DINNERS_PER_DAY, b.maxDinnersPerDay, 1, 10),
    minGuests: b.minGuests,
    maxGuests: b.maxGuests
  };
}
