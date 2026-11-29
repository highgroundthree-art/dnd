// Menu catalog. Prices and quantities are SAMPLES for the proof of concept;
// the chef sets the real ones.
//
// Quantities are for two guests and scale with the guest count.
// suppliedBy: 'customer' -> on the customer's grocery list (their store, their coupons)
//             'chef'     -> the chef brings it; chefPrice (for two guests) is billed through DND
// pantry: true -> most kitchens already have it; shown as "if you don't have it"

const customer = (item, qty, unit, extra = {}) => ({ item, qty, unit, suppliedBy: 'customer', ...extra });
const pantry = (item, qty, unit) => ({ item, qty, unit, suppliedBy: 'customer', pantry: true });
const chef = (item, qty, unit, chefPrice, note) => ({ item, qty, unit, suppliedBy: 'chef', chefPrice, note });

export const equipment = Object.freeze({
  grill: {
    label: 'A working gas grill or pellet grill (such as a Traeger)',
    why: 'The chef needs precise control of heat, temperature and cook time for the steaks.'
  }
});

export const menus = Object.freeze([
  {
    id: 'truffle-mushroom',
    name: 'Truffle and Wild Mushroom',
    cuisine: 'Northern Italian',
    tagline: 'An autumn evening in Piedmont, at your table.',
    courses: [
      { course: 'To start', dish: 'Burrata with roasted grapes', detail: 'Roasted red grapes, aged balsamic, toasted pistachio and grilled sourdough.' },
      { course: 'Pasta', dish: 'Pappardelle with wild mushroom ragù', detail: 'Fresh ribbons of pasta, slow-cooked mushrooms, thyme and black truffle butter.' },
      { course: 'Main', dish: 'Pork saltimbocca', detail: 'Pork tenderloin wrapped in prosciutto and sage, brown butter and lemon pan sauce, garlic broccolini.' },
      { course: 'Dessert', dish: 'Olive oil cake', detail: 'Tender citrus olive oil cake, whipped mascarpone and macerated berries.' }
    ],
    contains: ['dairy', 'gluten', 'eggs', 'pork', 'tree nuts'],
    pricing: { chefFeeForTwo: 175, perExtraGuest: 65 },
    groceryEstimateForTwo: { low: 75, high: 95 },
    chefHours: 3.5,
    requires: [],
    ingredients: [
      customer('Burrata', 8, 'oz'),
      customer('Red seedless grapes', 8, 'oz'),
      customer('Shelled pistachios', 2, 'oz'),
      customer('Sourdough bread', 1, 'small loaf'),
      customer('Fresh pappardelle', 9, 'oz'),
      customer('Mixed mushrooms (cremini, shiitake, oyster)', 12, 'oz'),
      customer('Shallots', 2, 'each'),
      customer('Garlic', 1, 'head'),
      customer('Fresh thyme', 1, 'bunch'),
      customer('Fresh sage', 1, 'bunch'),
      customer('Pork tenderloin', 1, 'lb'),
      customer('Prosciutto, thinly sliced', 3, 'oz'),
      customer('Parmigiano-Reggiano', 4, 'oz'),
      customer('Broccolini', 1, 'bunch'),
      customer('Lemons', 3, 'each'),
      customer('Mascarpone', 8, 'oz'),
      customer('Heavy cream', 1, 'cup'),
      customer('Mixed berries', 12, 'oz'),
      customer('Eggs', 3, 'each'),
      customer('Unsalted butter', 8, 'oz'),
      pantry('Extra-virgin olive oil', 0.5, 'cup'),
      pantry('Sugar', 1, 'cup'),
      pantry('All-purpose flour', 1.5, 'cup'),
      chef('Aged balsamic (12-year)', 2, 'tbsp', 6, 'A real aged balsamic; only a few spoonfuls are needed.'),
      chef('Black truffle butter', 2, 'oz', 9, 'Sold in larger tubs than one dinner needs.')
    ]
  },
  {
    id: 'amalfi-coast',
    name: 'Amalfi Coast',
    cuisine: 'Southern Italian seafood',
    tagline: 'Lemons, saffron and the sea.',
    courses: [
      { course: 'To start', dish: 'Lemon ricotta crostini', detail: 'Whipped lemon ricotta, Calabrian chili honey and fresh mint on toasted baguette.' },
      { course: 'Risotto', dish: 'Saffron risotto with seared shrimp', detail: 'Creamy saffron risotto, golden seared shrimp and bright gremolata.' },
      { course: 'Main', dish: 'Cod in acqua pazza', detail: 'Pan-roasted cod in a light broth of cherry tomatoes, capers, olives and white wine.' },
      { course: 'Dessert', dish: 'Lemon tiramisù', detail: 'Ladyfingers soaked in lemon syrup, layered with lemon mascarpone cream.' }
    ],
    contains: ['shellfish', 'fish', 'dairy', 'gluten', 'eggs'],
    pricing: { chefFeeForTwo: 185, perExtraGuest: 70 },
    groceryEstimateForTwo: { low: 85, high: 110 },
    chefHours: 3.5,
    requires: [],
    ingredients: [
      customer('Whole-milk ricotta', 15, 'oz'),
      customer('Baguette', 1, 'each'),
      customer('Fresh mint', 1, 'bunch'),
      customer('Lemons', 5, 'each'),
      customer('Arborio rice', 1, 'cup'),
      customer('Large shrimp, peeled and deveined', 12, 'oz'),
      customer('Flat-leaf parsley', 1, 'bunch'),
      customer('Garlic', 1, 'head'),
      customer('Shallots', 2, 'each'),
      customer('Low-sodium chicken or seafood stock', 32, 'oz'),
      customer('Parmigiano-Reggiano', 3, 'oz'),
      customer('Cod fillets', 12, 'oz'),
      customer('Cherry tomatoes', 1, 'pint'),
      customer('Capers', 1, 'small jar'),
      customer('Castelvetrano olives', 1, 'small jar'),
      customer('Dry white wine', 1, 'bottle', { note: 'Optional; the chef can use stock instead.' }),
      customer('Ladyfingers', 1, 'package'),
      customer('Mascarpone', 8, 'oz'),
      customer('Heavy cream', 1, 'cup'),
      customer('Eggs', 2, 'each'),
      customer('Unsalted butter', 4, 'oz'),
      pantry('Extra-virgin olive oil', 0.5, 'cup'),
      pantry('Sugar', 0.75, 'cup'),
      chef('Saffron threads', 0.5, 'g', 8, 'Expensive by the jar; one pinch flavors the risotto.'),
      chef('Calabrian chili honey', 2, 'tbsp', 4, 'The chef’s own blend.')
    ]
  },
  {
    id: 'oaxacan-evening',
    name: 'Oaxacan Evening',
    cuisine: 'Gourmet Mexican',
    tagline: 'The deep, smoky flavors of Oaxaca.',
    courses: [
      { course: 'To start', dish: 'Charred esquites', detail: 'Fire-charred corn, cotija, lime crema and chile.' },
      { course: 'Salad', dish: 'Jícama, orange and avocado', detail: 'Crisp jícama and citrus with a toasted pepita vinaigrette.' },
      { course: 'Main', dish: 'Chicken in mole negro', detail: 'Braised chicken in rich Oaxacan mole negro with sesame, red rice and warm handmade corn tortillas.' },
      { course: 'Dessert', dish: 'Mexican chocolate pots de crème', detail: 'Silky chocolate custard with cinnamon whipped cream.' }
    ],
    contains: ['dairy', 'eggs', 'sesame'],
    mayContain: ['tree nuts', 'peanuts', 'gluten'],
    mayContainNote: 'Traditional mole negro paste can contain nuts and bread. The chef can confirm the brand.',
    pricing: { chefFeeForTwo: 175, perExtraGuest: 65 },
    groceryEstimateForTwo: { low: 60, high: 80 },
    chefHours: 3.5,
    requires: [],
    ingredients: [
      customer('Sweet corn', 4, 'ears'),
      customer('Cotija cheese', 4, 'oz'),
      customer('Mexican crema', 8, 'oz'),
      customer('Limes', 6, 'each'),
      customer('Jícama', 1, 'small'),
      customer('Oranges', 2, 'each'),
      customer('Avocados', 2, 'each'),
      customer('Pepitas (pumpkin seeds)', 2, 'oz'),
      customer('Cilantro', 1, 'bunch'),
      customer('Bone-in chicken thighs', 1.5, 'lb'),
      customer('White onions', 2, 'each'),
      customer('Garlic', 1, 'head'),
      customer('Roma tomatoes', 2, 'each'),
      customer('Long-grain white rice', 1, 'cup'),
      customer('Low-sodium chicken stock', 32, 'oz'),
      customer('Masa harina', 2, 'lb bag'),
      customer('Sesame seeds', 1, 'oz'),
      customer('Heavy cream', 2, 'cup'),
      customer('Eggs', 4, 'each'),
      pantry('Vegetable oil', 0.5, 'cup'),
      pantry('Sugar', 0.5, 'cup'),
      pantry('Ground cinnamon', 1, 'tsp'),
      chef('Oaxacan mole negro paste', 8, 'oz', 12, 'From a specialty market; the heart of the dish.'),
      chef('Mexican chocolate tablets', 3, 'oz', 5, 'Stone-ground chocolate with cinnamon.')
    ]
  },
  {
    id: 'steakhouse',
    name: 'Steakhouse at Home',
    cuisine: 'American steakhouse',
    tagline: 'The steakhouse classics, done right on your own grill.',
    courses: [
      { course: 'To start', dish: 'Wedge salad', detail: 'Crisp iceberg, buttermilk blue cheese dressing, thick-cut bacon, cherry tomatoes and chives.' },
      { course: 'Main', dish: 'Reverse-seared ribeye', detail: 'Thick-cut ribeye, slow-cooked then seared over high heat, with chimichurri and herb butter.' },
      { course: 'Sides', dish: 'Smashed potatoes and grilled asparagus', detail: 'Crispy garlic-rosemary potatoes and charred asparagus with lemon.' },
      { course: 'Dessert', dish: 'Brown butter skillet cookie', detail: 'Warm chocolate chip skillet cookie with vanilla bean ice cream.' }
    ],
    contains: ['dairy', 'gluten', 'eggs', 'pork'],
    pricing: { chefFeeForTwo: 195, perExtraGuest: 75 },
    groceryEstimateForTwo: { low: 95, high: 130 },
    chefHours: 3,
    requires: ['grill'],
    ingredients: [
      customer('Iceberg lettuce', 1, 'head'),
      customer('Blue cheese crumbles', 4, 'oz'),
      customer('Thick-cut bacon', 8, 'oz'),
      customer('Cherry tomatoes', 1, 'pint'),
      customer('Chives', 1, 'bunch'),
      customer('Buttermilk', 1, 'cup'),
      customer('Ribeye steaks, 1.5 inches thick', 2, 'steaks (14–16 oz each)'),
      customer('Flat-leaf parsley', 1, 'bunch'),
      customer('Fresh oregano', 1, 'bunch'),
      customer('Red wine vinegar', 1, 'small bottle'),
      customer('Garlic', 1, 'head'),
      customer('Shallot', 1, 'each'),
      customer('Baby gold potatoes', 1.5, 'lb'),
      customer('Fresh rosemary', 1, 'bunch'),
      customer('Asparagus', 1, 'bunch'),
      customer('Lemons', 2, 'each'),
      customer('Unsalted butter', 8, 'oz'),
      customer('Semi-sweet chocolate chips', 1, 'bag'),
      customer('Vanilla bean ice cream', 1, 'pint'),
      customer('Eggs', 2, 'each'),
      pantry('Mayonnaise', 0.5, 'cup'),
      pantry('All-purpose flour', 1.5, 'cup'),
      pantry('Brown sugar', 0.75, 'cup'),
      pantry('Extra-virgin olive oil', 0.5, 'cup'),
      chef('House steak rub', 2, 'tbsp', 4, 'The chef’s own blend.'),
      chef('Flaky finishing salt', 1, 'tbsp', 3, 'For finishing the steaks.')
    ]
  }
]);

// Names for menu choices from the first build, so older requests still display properly.
export const legacyMenuNames = Object.freeze({
  signature: 'Signature dinner',
  custom: 'Your menu, your story',
  celebration: 'A little more to celebrate'
});
