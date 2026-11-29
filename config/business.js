// Starting settings for a new chef. Each chef has their own copy in the database
// and can change it (within the platform limits in config/platform.js).
// Secrets (API keys, passwords) never go here; they belong in .env.

export const chefDefaults = Object.freeze({
  timeZone: 'America/Phoenix',
  intro: 'Restaurant-quality dinners cooked in your kitchen, and the kitchen left clean.',

  booking: Object.freeze({
    windowDays: 30,               // how far ahead customers can book ("calendar projection")
    minLeadDays: 5,               // soonest bookable dinner, in days from today
    deliveryDaysBeforeDinner: 2,  // groceries arrive this many days before dinner (calendar trigger)
    maxDinnersPerDay: 1,          // confirmed dinners count toward it
    minGuests: 2,
    maxGuests: 8
  }),

  services: Object.freeze({ dinner: true, inHomePrep: false, offsitePrep: false }),

  branding: Object.freeze({ accent: '#d69c73', tagline: 'Stay in. Make it an occasion.' })
});

// Booking settings with optional overrides (used by tests and the pricing helpers).
export function bookingSettings(env = process.env, base = chefDefaults.booking) {
  const num = (value, fallback, min, max) => {
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  };
  return {
    windowDays: num(env.BOOKING_WINDOW_DAYS, base.windowDays, 1, 730),
    minLeadDays: num(env.BOOKING_MIN_LEAD_DAYS, base.minLeadDays, 0, 60),
    deliveryDaysBeforeDinner: base.deliveryDaysBeforeDinner,
    maxDinnersPerDay: num(env.MAX_DINNERS_PER_DAY, base.maxDinnersPerDay, 1, 10),
    minGuests: base.minGuests,
    maxGuests: base.maxGuests
  };
}
