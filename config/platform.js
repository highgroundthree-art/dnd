// Platform rules, set by the platform operator (High Ground Three).
// Chefs control their own prices, menus and settings, but only inside these limits.
// Customers then choose only from what a chef offers, inside the chef's limits.
// That layering keeps every order something one chef can cook in a home kitchen.

export const platform = Object.freeze({
  name: 'DND',

  // Each service is its own toggle. A chef turns on only the ones they offer;
  // `live: false` means the platform hasn't launched that service yet.
  services: Object.freeze({
    dinner: { label: 'Date-night dinner', description: 'The chef cooks and serves a dinner in the customer’s home.', live: true },
    inHomePrep: { label: 'In-home meal prep', description: 'The chef preps the customer’s meals for the week in their kitchen, with them there.', live: false },
    offsitePrep: { label: 'Meal prep with delivery', description: 'The chef preps meals in their own licensed kitchen and delivers them.', live: false }
  }),

  limits: Object.freeze({
    dinner: Object.freeze({
      minGuests: 1,
      maxGuests: 12,            // the most one chef can serve well in a home kitchen
      maxCourses: 6,
      maxDinnersPerDay: 2,
      chefFeeForTwo: { min: 50, max: 2000 },
      perExtraGuest: { min: 0, max: 500 },
      chefSupplyPrice: { min: 0, max: 200 }
    }),
    booking: Object.freeze({
      maxWindowDays: 365,       // chefs choose their own window up to this
      minLeadDays: 3            // never less than grocery delivery (2 days) plus one
    })
  })
});

const clampInt = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

// Applies the platform ceilings to a chef's booking settings.
export function applyPlatformLimits(s) {
  const d = platform.limits.dinner, b = platform.limits.booking;
  const minGuests = clampInt(s.minGuests, d.minGuests, d.maxGuests, 2);
  return {
    ...s,
    windowDays: clampInt(s.windowDays, 1, b.maxWindowDays, 30),
    minLeadDays: clampInt(s.minLeadDays, b.minLeadDays, 60, 5),
    deliveryDaysBeforeDinner: 2,
    maxDinnersPerDay: clampInt(s.maxDinnersPerDay, 1, d.maxDinnersPerDay, 1),
    minGuests,
    maxGuests: clampInt(s.maxGuests, minGuests, d.maxGuests, 8)
  };
}
