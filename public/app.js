const slug = (location.pathname.match(/^\/c\/([a-z0-9-]+)/) || [])[1] || '';
const api = `/api/c/${slug}`;
const cards = document.querySelector('#menu-cards');
const form = document.querySelector('#request-form');
const select = form.querySelector('select[name="menuId"]');
const guests = form.querySelector('input[name="guestCount"]');
const date = form.querySelector('input[name="eventDate"]');
const grill = document.querySelector('#grill-confirm');
const estimate = document.querySelector('#estimate');
const status = document.querySelector('#form-status');

const el = (tag, className, text) => { const n = document.createElement(tag); if (className) n.className = className; if (text !== undefined) n.textContent = text; return n; };
const dollars = n => `$${Math.round(n).toLocaleString('en-US')}`;
const range = r => r.low === r.high ? dollars(r.low) : `${dollars(r.low)}–${dollars(r.high)}`;
const longDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }); };
const fmtQty = q => { const whole = Math.floor(q), frac = q - whole; const f = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[frac] || ''; return whole ? `${whole}${f}` : f || String(q); };

let catalog = null;

// The chef's own headline, words and color on their page.
function personalize({ chef, branding }) {
  const eyebrow = document.querySelector('#hero-eyebrow');
  eyebrow.textContent = ['Private chef', chef.serviceArea || 'In your home'].join(' \u00b7 ').toUpperCase();
  const tagline = (branding?.tagline || '').trim();
  if (tagline) {
    const title = document.querySelector('#hero-title');
    // Set the last sentence in the accent italic, the way the site's headings are set.
    const parts = tagline.match(/^(.*?[.!?])\s+(.+)$/);
    if (parts) { title.replaceChildren(document.createTextNode(parts[1]), document.createElement('br'), Object.assign(document.createElement('em'), { textContent: parts[2] })); }
    else title.textContent = tagline;
  }
  if (chef.intro) document.querySelector('#hero-intro').textContent = chef.intro;
  const sign = document.querySelector('#chef-sign');
  sign.textContent = `Chef ${chef.name}`; sign.hidden = false;
  if (branding?.accent && /^#[0-9a-f]{6}$/i.test(branding.accent)) document.documentElement.style.setProperty('--accent', branding.accent);
}
let unavailable = new Set();
const dateHint = document.createElement('span');
dateHint.className = 'date-hint';
dateHint.setAttribute('aria-live', 'polite');
date.closest('label').append(dateHint);

function checkDate() {
  const v = date.value;
  let message = '';
  if (v && catalog && (v < catalog.booking.earliest || v > catalog.booking.latest)) message = `Choose a date from ${longDate(catalog.booking.earliest)} through ${longDate(catalog.booking.latest)}.`;
  else if (v && unavailable.has(v)) message = `${catalog?.chef.name || 'The chef'} is booked on ${longDate(v)}. Choose another date.`;
  date.setCustomValidity(message);
  dateHint.textContent = message || (v && catalog ? `Groceries would arrive ${longDate(addDaysIso(v, -catalog.booking.deliveryDaysBeforeDinner))}.` : '');
  dateHint.classList.toggle('is-error', Boolean(message));
}
const addDaysIso = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };

function loadAvailability() {
  return fetch(`${api}/availability`).then(r => r.json()).then(a => { unavailable = new Set(a.unavailable); checkDate(); }).catch(() => {});
}

function card(menu, index) {
  const chef = catalog.chef.name;
  const q = menu.quoteForTwo;
  const article = el('article', 'menu-card');
  article.id = `menu-${menu.id}`;
  article.append(el('p', 'menu-cuisine', menu.cuisine), el('h3', '', menu.name), el('p', 'menu-tagline', menu.tagline));

  const courses = el('ol', 'courses');
  for (const c of menu.courses) {
    const li = el('li');
    li.append(el('span', 'course-name', c.course), el('strong', '', c.dish), el('span', 'course-detail', c.detail));
    courses.append(li);
  }
  article.append(courses);

  if (menu.requires.length) {
    const need = el('p', 'menu-requires');
    need.append(el('strong', '', 'Needs a grill. '), document.createTextNode(menu.requires.map(r => `${r.label}. ${r.why}`).join(' ')));
    article.append(need);
  }

  const price = el('div', 'menu-price');
  price.append(el('p', 'price-total', `${range(q.totalEstimate)} for two`), el('p', 'price-split', `${dollars(q.dueToBusiness)} to ${chef} for cooking, serving, cleanup and specialty ingredients, plus about ${range(q.groceryEstimate)} in groceries you buy at your own store.`));
  article.append(price);

  const details = el('details', 'grocery');
  details.append(el('summary', '', 'See the grocery list'));
  const list = el('ul');
  for (const g of menu.groceryListForTwo.filter(g => !g.pantry)) list.append(el('li', '', `${g.item}: ${fmtQty(g.qty)} ${g.unit}${g.note ? ` (${g.note})` : ''}`));
  const pantryItems = menu.groceryListForTwo.filter(g => g.pantry).map(g => g.item.toLowerCase());
  details.append(list);
  if (pantryItems.length) details.append(el('p', 'grocery-pantry', `From your pantry, if you have them: ${pantryItems.join(', ')}.`));
  if (menu.chefBrings.length) details.append(el('p', 'grocery-chef', `${chef} brings: ${menu.chefBrings.map(c => c.item.toLowerCase()).join(', ')}.`));
  const allergens = [...menu.contains, ...menu.mayContain.map(a => `may contain ${a}`)];
  details.append(el('p', 'grocery-allergens', `Contains ${allergens.join(', ')}.${menu.mayContainNote ? ` ${menu.mayContainNote}` : ''}`));
  article.append(details);

  const link = el('a', 'menu-book', 'Book this dinner');
  link.href = '#request';
  link.addEventListener('click', () => { select.value = menu.id; update(); });
  article.append(link);
  return article;
}

function update() {
  const menu = catalog?.menus.find(m => m.id === select.value);
  grill.hidden = !menu?.requires.some(r => r.id === 'grill');
  grill.querySelector('input').required = !grill.hidden;
  if (!menu) { estimate.hidden = true; return; }
  guests.min = menu.guests.min; guests.max = menu.guests.max;
  const count = Number(guests.value);
  if (!Number.isInteger(count) || count < menu.guests.min || count > menu.guests.max) {
    estimate.hidden = false; estimate.textContent = `${menu.name} is for ${menu.guests.min} to ${menu.guests.max} guests.`; return;
  }
  estimate.hidden = false;
  const ticket = ++quoteTicket;
  fetch(`${api}/quote?menu=${encodeURIComponent(menu.id)}&guests=${count}`).then(r => r.json()).then(({ quote: q, error }) => {
    if (ticket !== quoteTicket) return;
    estimate.textContent = q ? `Estimated total for ${count}: ${range(q.totalEstimate)}, groceries included. About ${range(q.perPersonEstimate)} per person.` : error;
  }).catch(() => { if (ticket === quoteTicket) estimate.hidden = true; });
}
let quoteTicket = 0;

fetch(`${api}/menus`).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(data => {
  catalog = data;
  cards.replaceChildren(...catalog.menus.map(card));
  document.title = `Chef ${catalog.chef.name} | Date Night Dinners`;
  personalize(catalog);
  for (const m of catalog.menus) { const o = el('option', '', m.name); o.value = m.id; select.append(o); }
  date.min = catalog.booking.earliest; date.max = catalog.booking.latest;
  document.querySelector('#timing-note').textContent = `Book a dinner from ${longDate(catalog.booking.earliest)} through ${longDate(catalog.booking.latest)}. Groceries arrive ${catalog.booking.deliveryDaysBeforeDinner} days before dinner, so there is time to replace anything missing.`;
  update();
  loadAvailability();
}).catch(() => { cards.textContent = 'Menus could not be loaded. Refresh the page to try again.'; });

select.addEventListener('change', update);
date.addEventListener('change', checkDate);
guests.addEventListener('input', update);

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true; status.textContent = 'Sending your request…'; status.className = 'form-status';
  const data = Object.fromEntries(new FormData(form).entries());
  data.equipment = data.grill ? ['grill'] : [];
  delete data.grill;
  try {
    const response = await fetch(`${api}/requests`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Your request was not sent. Check the form and try again.');
    status.textContent = `Request sent. Your reference is ${result.id}. Watch your email for confirmation of your date; nothing is booked yet.`;
    status.classList.add('success'); form.reset(); update(); checkDate();
  } catch (error) { status.textContent = error.message; status.classList.add('error'); loadAvailability(); }
  finally { submit.disabled = false; }
});
