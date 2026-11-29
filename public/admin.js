const $ = selector => document.querySelector(selector);
const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter(c => c !== null && c !== undefined && c !== false));
  return node;
};

const labels = { all: 'All', new: 'New', contacted: 'Contacted', quoted: 'Quoted', confirmed: 'Confirmed', closed: 'Closed' };
const state = { chef: null, requests: [], statuses: ['new', 'contacted', 'quoted', 'confirmed', 'closed'], filter: 'all', query: '', sort: 'event', selectedId: null, draft: null };

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const parseDay = iso => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (iso, options) => new Intl.DateTimeFormat('en-US', options).format(parseDay(iso));
const money = n => n === null || n === undefined ? '' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
const clock = hhmm => { if (!hhmm) return ''; const [h, m] = hhmm.split(':').map(Number); return new Date(2000, 0, 1, h, m).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };
const stamp = iso => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

let toastTimer;
function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.classList.add('is-on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('is-on'), 2400);
}

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) { lock('Your session ended. Sign in again.'); throw new Error('Unauthorized'); }
  if (!response.ok) throw new Error(data.error || 'The request desk could not reach the server. Check that it is running and try again.');
  return data;
}

async function load() {
  const data = await api('/api/desk/requests');
  state.requests = data.requests;
  if (data.statuses) state.statuses = data.statuses;
  if (state.selectedId && !state.requests.some(r => r.id === state.selectedId)) select(null);
  render();
}

function lock(message = '') {
  state.chef = null; state.requests = []; state.selectedId = null; state.draft = null;
  $('#desk').hidden = true; $('#lock').hidden = false;
  if (typeof showView === 'function') showView('requests');
  $('#lock-status').textContent = message;
  $('#email').focus();
}

function visible() {
  const q = state.query.trim().toLowerCase();
  const digits = q.replace(/\D/g, '');
  return state.requests
    .filter(r => state.filter === 'all' || r.status === state.filter)
    .filter(r => !q || [r.name, r.email, r.postal_code, r.occasion].some(v => (v || '').toLowerCase().includes(q)) || (digits.length >= 3 && r.phone.replace(/\D/g, '').includes(digits)))
    .sort((a, b) => {
      if (state.sort === 'received') return b.created_at.localeCompare(a.created_at);
      const t = today(), aPast = a.event_date < t, bPast = b.event_date < t;
      if (aPast !== bPast) return aPast ? 1 : -1;
      return aPast ? b.event_date.localeCompare(a.event_date) : a.event_date.localeCompare(b.event_date);
    });
}

function renderFilters() {
  const counts = { all: state.requests.length };
  for (const s of state.statuses) counts[s] = state.requests.filter(r => r.status === s).length;
  $('#filters').replaceChildren(...['all', ...state.statuses].map(key =>
    el('button', { type: 'button', class: 'filter', 'aria-pressed': String(state.filter === key), onclick: () => { state.filter = key; render(); } }, labels[key] || key, el('b', {}, String(counts[key])))
  ));
  const open = state.requests.filter(r => !['confirmed', 'closed'].includes(r.status)).length;
  $('#count').textContent = state.requests.length ? `${open} waiting on you, ${counts.confirmed || 0} confirmed` : '';
}

function renderTickets() {
  const list = visible();
  const t = today();
  $('#tickets').replaceChildren(...list.map(r => {
    const alert = r.dietary_notes.trim();
    return el('li', {},
      el('button', { type: 'button', class: `ticket${r.event_date < t ? ' is-past' : ''}`, 'aria-current': String(r.id === state.selectedId), dataset: { status: r.status }, onclick: () => select(r.id) },
        el('span', { class: 'ticket-stub' },
          el('span', { class: 'stub-month' }, fmt(r.event_date, { month: 'short' })),
          el('span', { class: 'stub-day' }, fmt(r.event_date, { day: 'numeric' })),
          el('span', { class: 'stub-weekday' }, fmt(r.event_date, { weekday: 'short' }))),
        el('span', { class: 'ticket-body' },
          el('span', { class: 'ticket-name' }, r.name),
          el('span', { class: 'ticket-meta' }, `${r.menu_name} for ${r.guest_count}${r.occasion ? `, ${r.occasion}` : ''}`),
          el('span', { class: 'ticket-foot' },
            el('span', { class: 'chip' }, labels[r.status] || r.status),
            r.quote_amount !== null ? el('span', { class: 'ticket-meta' }, money(r.quote_amount)) : null,
            alert ? el('span', { class: 'flag' }, 'Dietary notes') : null))));
  }));
  const empty = $('#empty');
  empty.hidden = list.length > 0;
  if (!state.requests.length) empty.textContent = 'No requests yet. New dinner requests from the website will appear here.';
  else if (state.query) empty.textContent = `Nothing matches “${state.query}”. Try a name, email, phone number or ZIP code.`;
  else empty.textContent = `No requests are marked ${labels[state.filter].toLowerCase()} right now.`;
}

function isDirty() {
  const r = state.requests.find(x => x.id === state.selectedId);
  if (!r || !state.draft) return false;
  const d = state.draft;
  return d.status !== r.status || d.adminNotes !== r.admin_notes || d.confirmedTime !== r.confirmed_time || d.quote !== (r.quote_amount === null ? '' : String(r.quote_amount));
}

function select(id) {
  if (id !== state.selectedId && isDirty() && !window.confirm('You have unsaved changes to this request. Leave without saving?')) return;
  state.selectedId = id;
  const r = state.requests.find(x => x.id === id);
  state.draft = r ? { status: r.status, adminNotes: r.admin_notes, confirmedTime: r.confirmed_time, quote: r.quote_amount === null ? '' : String(r.quote_amount) } : null;
  $('#desk').classList.toggle('has-selection', Boolean(r));
  render();
  if (r && window.matchMedia('(max-width: 860px)').matches) window.scrollTo(0, 0);
}

function note(title, text, alert = false) {
  return el('div', { class: `note${alert && text ? ' is-alert' : ''}` }, el('h4', {}, title), el('p', { class: text ? '' : 'none' }, text || 'Nothing added'));
}

function renderDetail() {
  const detail = $('#detail');
  const r = state.requests.find(x => x.id === state.selectedId);
  if (!r) { detail.replaceChildren(el('div', { class: 'detail-empty' }, el('p', {}, state.requests.length ? 'Choose a request to see the details and plan the dinner.' : 'When a request arrives, choose it here to plan the dinner.'))); return; }
  const d = state.draft;
  const saveState = el('p', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
  const refreshSaveState = () => { const dirty = isDirty(); saveState.textContent = dirty ? 'Unsaved changes' : ''; saveState.className = `save-state${dirty ? ' is-dirty' : ''}`; };
  const currentIndex = () => state.statuses.indexOf(d.status);
  const steps = el('ol', { class: 'steps', dataset: { status: d.status }, 'aria-labelledby': 'status-label' });
  const paintSteps = () => {
    steps.dataset.status = d.status;
    steps.replaceChildren(...state.statuses.map((s, i) => el('li', { class: `step${i < currentIndex() ? ' is-done' : ''}${i === currentIndex() ? ' is-current' : ''}` },
      el('button', { type: 'button', 'aria-pressed': String(i === currentIndex()), onclick: () => { d.status = s; paintSteps(); refreshSaveState(); } }, labels[s] || s))));
  };
  paintSteps();
  const bind = (key) => event => { d[key] = event.target.value; refreshSaveState(); };
  const saveButton = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Save changes');

  const form = el('form', { class: 'plan', onsubmit: async event => {
    event.preventDefault();
    const quoteText = d.quote.trim().replace(/[$,]/g, '');
    const quoteAmount = quoteText === '' ? null : Number(quoteText);
    if (quoteAmount !== null && (!Number.isFinite(quoteAmount) || quoteAmount < 0)) { saveState.textContent = 'Enter the quote as a dollar amount, like 285 or 285.50.'; saveState.className = 'save-state is-error'; return; }
    saveButton.disabled = true; saveState.textContent = 'Saving…'; saveState.className = 'save-state';
    try {
      const { request } = await api(`/api/desk/requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status: d.status, adminNotes: d.adminNotes, confirmedTime: d.confirmedTime, quoteAmount }) });
      Object.assign(r, request);
      state.draft = { status: r.status, adminNotes: r.admin_notes, confirmedTime: r.confirmed_time, quote: r.quote_amount === null ? '' : String(r.quote_amount) };
      render();
      toast(`Saved changes for ${r.name}`);
    } catch (error) {
      if (error.message !== 'Unauthorized') { saveState.textContent = error.message; saveState.className = 'save-state is-error'; saveButton.disabled = false; }
    }
  } },
    el('h3', {}, 'Your plan'),
    el('div', { class: 'field' }, el('span', { class: 'field-label', id: 'status-label' }, 'Status'), steps),
    el('div', { class: 'pair' },
      el('div', { class: 'field' }, el('label', { for: 'quote' }, 'Chef service quote'),
        el('div', { class: 'money' }, el('span', { 'aria-hidden': 'true' }, '$'), el('input', { id: 'quote', inputmode: 'decimal', value: d.quote, placeholder: '0.00', oninput: bind('quote') }))),
      el('div', { class: 'field' }, el('label', { for: 'time' }, 'Confirmed arrival time'),
        el('input', { id: 'time', type: 'time', value: d.confirmedTime, oninput: bind('confirmedTime') }))),
    el('div', { class: 'field' }, el('label', { for: 'notes' }, 'Private notes'),
      el('textarea', { id: 'notes', rows: '6', maxlength: '4000', placeholder: 'Calls, menu ideas, grocery order, anything to remember', oninput: bind('adminNotes') }, d.adminNotes)),
    el('div', { class: 'save-row' }, saveButton, saveState),
    r.updated_at ? el('p', { class: 'stamp' }, `Last saved ${stamp(r.updated_at)}`) : null);

  const telHref = `tel:${r.phone.replace(/[^\d+]/g, '')}`;
  detail.replaceChildren(
    el('button', { class: 'btn btn-quiet back', type: 'button', onclick: () => select(null) }, 'Back to requests'),
    el('header', { class: 'detail-head', dataset: { status: r.status } },
      el('p', { class: 'detail-date' }, `${fmt(r.event_date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${r.confirmed_time ? ` at ${clock(r.confirmed_time)}` : ''}`),
      el('h2', { class: 'detail-name' }, r.name),
      el('div', { class: 'contact' },
        el('a', { href: `mailto:${r.email}?subject=${encodeURIComponent('Your Date Night Dinners request')}` }, r.email),
        el('a', { href: telHref }, r.phone))),
    el('div', { class: 'detail-grid' },
      el('section', { class: 'detail-block' },
        el('h3', {}, 'Their request'),
        el('dl', { class: 'facts' },
          el('dt', {}, 'Dinner'), el('dd', {}, r.menu_name),
          el('dt', {}, 'Guests'), el('dd', {}, String(r.guest_count)),
          el('dt', {}, 'Occasion'), el('dd', { class: r.occasion ? '' : 'none' }, r.occasion || 'Not given'),
          el('dt', {}, 'ZIP code'), el('dd', {}, r.postal_code),
          el('dt', {}, 'Received'), el('dd', {}, stamp(r.created_at))),
        note('Dietary needs or allergies', r.dietary_notes, true),
        note('Kitchen details', r.kitchen_notes),
        note('Anything else', r.message)),
      el('section', { class: 'detail-block' }, form)));
  refreshSaveState();
}

function render() {
  renderFilters();
  renderTickets();
  renderDetail();
}

function openDesk(chef) {
  state.chef = chef;
  $('#desk-title').textContent = `${chef.name}\u2019s desk`;
  $('#my-page').href = `/c/${chef.slug}`;
  $('#lock').hidden = true; $('#desk').hidden = false; $('#lock-status').textContent = '';
}

$('#auth').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter || $('#auth button');
  button.disabled = true; $('#lock-status').textContent = 'Signing in\u2026';
  try {
    const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('#email').value, password: $('#password').value }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Sign-in failed. Try again.');
    $('#password').value = '';
    openDesk(data.chef);
    await load();
  } catch (error) {
    $('#lock-status').textContent = error.message;
  } finally { button.disabled = false; }
});

// Stay signed in across refreshes: the session lives in a private cookie.
fetch('/api/auth/me').then(r => r.ok ? r.json() : null).then(data => { if (data) { openDesk(data.chef); return load(); } }).catch(() => {});

$('#search').addEventListener('input', e => { state.query = e.target.value; renderTickets(); });
$('#sort').addEventListener('change', e => { state.sort = e.target.value; renderTickets(); });
$('#refresh').addEventListener('click', async () => {
  if (isDirty() && !window.confirm('Refreshing will discard your unsaved changes. Continue?')) return;
  try { await load(); select(state.selectedId); toast('Requests refreshed'); } catch (error) { if (error.message !== 'Unauthorized') toast(error.message); }
});
$('#lock-desk').addEventListener('click', async () => {
  if (isDirty() && !window.confirm('Sign out and discard unsaved changes?')) return;
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  lock();
});
window.addEventListener('beforeunload', event => { if (isDirty()) event.preventDefault(); });

// ----- Calendar view -----
const cal = { month: null, data: { blocks: [], requests: [] }, feedConfigured: false };
const isoToday = () => today();
const monthStart = ym => `${ym}-01`;
const shiftMonth = (ym, n) => { const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const daysIn = ym => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const plusDays = (iso, n) => { const [y, m, d] = iso.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const shortRange = (a, b) => a === b ? fmt(a, { month: 'short', day: 'numeric' }) : `${fmt(a, { month: 'short', day: 'numeric' })} to ${fmt(b, { month: 'short', day: 'numeric' })}`;

function showView(view) {
  document.querySelectorAll('.view-tab').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
  $('#requests-view').hidden = view !== 'requests';
  $('#requests-toolbar').hidden = view !== 'requests';
  $('#calendar-view').hidden = view !== 'calendar';
  $('#menus-view').hidden = view !== 'menus';
  $('#settings-view').hidden = view !== 'settings';
  if (view === 'menus') loadMenus();
  if (view === 'settings') renderSettings();
  if (view === 'calendar') {
    if (cal.month) { loadCalendar(); return; }
    // Open on the month of the first bookable date, so the chef sees what's coming.
    api(`/api/desk/calendar?from=${isoToday()}&to=${isoToday()}`).then(a => a.earliest.slice(0, 7)).catch(() => isoToday().slice(0, 7))
      .then(month => { cal.month = month; loadCalendar(); });
  }
}

async function loadCalendar() {
  const first = monthStart(cal.month);
  const from = plusDays(first, -7), to = plusDays(first, daysIn(cal.month) + 7);
  try {
    const data = await api(`/api/desk/calendar?from=${from}&to=${to}`);
    cal.data = data;
    renderCalendar();
  } catch (error) { if (error.message !== 'Unauthorized') toast(error.message); }
}

function renderCalendar() {
  const ym = cal.month, first = monthStart(ym);
  $('#month-title').textContent = fmt(first, { month: 'long', year: 'numeric' });
  const lead = parseDay(first).getDay();
  const t = isoToday();
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(el('li', { class: 'day is-filler', 'aria-hidden': 'true' }));
  for (let n = 1; n <= daysIn(ym); n++) {
    const iso = `${ym}-${String(n).padStart(2, '0')}`;
    const block = cal.data.blocks.find(b => b.start_date <= iso && b.end_date >= iso);
    const dinners = cal.data.requests.filter(r => r.event_date === iso);
    const groceries = cal.data.requests.filter(r => r.grocery_delivery_date === iso && r.status === 'confirmed');
    const items = [
      ...dinners.map(r => el('li', {}, el('button', { type: 'button', class: `cal-item ${r.status === 'confirmed' ? 'is-dinner' : 'is-pending'}`, dataset: { status: r.status }, onclick: () => { showView('requests'); select(r.id); } },
        `${r.status === 'confirmed' && r.confirmed_time ? `${clock(r.confirmed_time)} ` : ''}${r.name}`, el('span', { class: 'visually-hidden' }, r.status === 'confirmed' ? ', confirmed dinner' : `, request marked ${labels[r.status]}`)))),
      ...groceries.map(r => el('li', { class: 'cal-item is-groceries' }, `Groceries: ${r.name.split(/\s+/)[0]}`))
    ];
    const label = `${fmt(iso, { weekday: 'long', month: 'long', day: 'numeric' })}${block ? ', blocked' : ''}`;
    cells.push(el('li', { class: `day${block ? ' is-blocked' : ''}${iso === t ? ' is-today' : ''}${iso < t ? ' is-past' : ''}` },
      el('button', { type: 'button', class: 'day-num', 'aria-label': `${label}. Block this day.`, onclick: () => { $('#block-start').value = iso; $('#block-end').value = iso; $('#block-note').focus(); } }, String(n)),
      block ? el('span', { class: 'block-tag' }, block.note || 'Blocked') : null,
      items.length ? el('ul', { class: 'cal-items' }, items) : null));
  }
  $('#days').replaceChildren(...cells);

  const upcoming = cal.data.blocks.filter(b => b.end_date >= t);
  $('#blocks').replaceChildren(...(upcoming.length ? upcoming.map(b => el('li', {},
    el('span', {}, el('strong', {}, shortRange(b.start_date, b.end_date)), b.note ? ` ${b.note}` : ''),
    el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: async () => {
      try { await api(`/api/desk/blocks/${b.id}`, { method: 'DELETE' }); toast(`Unblocked ${shortRange(b.start_date, b.end_date)}`); loadCalendar(); }
      catch (error) { if (error.message !== 'Unauthorized') toast(error.message); }
    } }, 'Unblock'))) : [el('li', { class: 'none' }, 'No dates blocked in this view.')]));

  const feedUrl = state.chef?.feedUrl?.startsWith('/') ? `${location.origin}${state.chef.feedUrl}` : state.chef?.feedUrl;
  const copy = el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: async () => {
    try { await navigator.clipboard.writeText(feedUrl); toast('Calendar link copied'); } catch { toast('Select the link and copy it'); }
  } }, 'Copy link');
  $('#feed-help').replaceChildren(
    el('h3', {}, 'Bookings on your phone'),
    el('p', {}, 'Add this private link to Google Calendar ("Other calendars", then "From URL") or Apple Calendar ("New Calendar Subscription"). Confirmed dinners and grocery deliveries appear there automatically. Keep the link private.'),
    el('input', { class: 'feed-url', readonly: true, value: feedUrl || '', 'aria-label': 'Your private calendar link', onfocus: e => e.target.select() }),
    copy);
}

$('#block-form').addEventListener('submit', async event => {
  event.preventDefault();
  const statusLine = $('#block-status');
  const startDate = $('#block-start').value, endDate = $('#block-end').value || startDate;
  statusLine.className = 'save-state'; statusLine.textContent = 'Blocking…';
  try {
    await api('/api/desk/blocks', { method: 'POST', body: JSON.stringify({ startDate, endDate, note: $('#block-note').value }) });
    statusLine.textContent = '';
    event.target.reset();
    toast(`Blocked ${shortRange(startDate, endDate)}`);
    cal.month = startDate.slice(0, 7);
    loadCalendar();
  } catch (error) { if (error.message !== 'Unauthorized') { statusLine.textContent = error.message; statusLine.className = 'save-state is-error'; } }
});
$('#block-start').addEventListener('change', e => { if (!$('#block-end').value || $('#block-end').value < e.target.value) $('#block-end').value = e.target.value; });
$('#prev-month').addEventListener('click', () => { cal.month = shiftMonth(cal.month, -1); loadCalendar(); });
$('#next-month').addEventListener('click', () => { cal.month = shiftMonth(cal.month, 1); loadCalendar(); });
document.querySelectorAll('.view-tab').forEach(b => b.addEventListener('click', () => showView(b.dataset.view)));

// ----- Menus and prices -----
const mx = { menus: [], limits: null, units: [], equipment: {}, selected: null, draft: null, saved: '' };
const usd = n => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(n) ? 0 : 2 }).format(n);
const r5 = n => Math.round(n / 5) * 5;
const clone = o => JSON.parse(JSON.stringify(o));
const menuDirty = () => mx.draft && JSON.stringify(mx.draft) !== mx.saved;

async function loadMenus(keepId) {
  try {
    const data = await api('/api/desk/menus');
    Object.assign(mx, { menus: data.menus, limits: data.limits, units: data.units, equipment: data.equipment });
    const id = keepId || mx.selected || mx.menus[0]?.id;
    pickMenu(id, true);
  } catch (error) { if (error.message !== 'Unauthorized') toast(error.message); }
}

function pickMenu(id, force = false) {
  if (!force && id !== mx.selected && menuDirty() && !window.confirm('You have unsaved changes to this menu. Leave without saving?')) return;
  const m = mx.menus.find(x => x.id === id);
  mx.selected = m?.id || null;
  mx.draft = m ? clone({ ...m, minGuests: m.minGuests ?? state.chef.settings.minGuests, maxGuests: m.maxGuests ?? state.chef.settings.maxGuests }) : null;
  mx.saved = JSON.stringify(mx.draft);
  renderMenuList(); renderMenuEditor();
}

function menuPrice(m) {
  const supplies = m.ingredients.filter(i => i.suppliedBy === 'chef').reduce((s, i) => s + (Number(i.chefPrice) || 0), 0);
  const fee = Number(m.pricing.chefFeeForTwo) || 0;
  const g = m.groceryEstimateForTwo;
  return { fee, supplies, earn: fee + supplies, low: r5(fee + supplies + (Number(g.low) || 0)), high: r5(fee + supplies + (Number(g.high) || 0)) };
}

function renderMenuList() {
  $('#menu-list').replaceChildren(...mx.menus.map(m => {
    const p = menuPrice(m.id === mx.selected && mx.draft ? mx.draft : m);
    return el('li', {}, el('button', { type: 'button', class: 'menu-pick', 'aria-current': String(m.id === mx.selected), onclick: () => pickMenu(m.id) },
      el('span', { class: 'menu-pick-name' }, m.id === mx.selected && mx.draft ? mx.draft.name || 'Untitled menu' : m.name),
      el('span', { class: 'menu-pick-meta' }, `${m.cuisine || 'Dinner'} · ${usd(p.low)}–${usd(p.high)} for two`),
      el('span', { class: `menu-pick-state${m.active ? '' : ' is-hidden'}` }, m.active ? 'On your page' : 'Hidden')));
  }));
}

function field(label, input, hint) {
  const id = `f-${Math.random().toString(36).slice(2, 9)}`;
  const control = input.matches('input, select, textarea') ? input : input.querySelector('input, select, textarea');
  if (control) control.id = id;
  return el('div', { class: 'field' }, el('label', { for: id }, label), input, hint ? el('p', { class: 'hint' }, hint) : null);
}
function moneyInput(value, onInput, attrs = {}) {
  return el('div', { class: 'money' }, el('span', { 'aria-hidden': 'true' }, '$'), el('input', { inputmode: 'decimal', value: value ?? '', oninput: e => onInput(e.target.value), ...attrs }));
}

function renderMenuEditor() {
  const box = $('#menu-editor');
  const d = mx.draft;
  if (!d) { box.replaceChildren(el('p', { class: 'detail-empty' }, 'Choose a menu to edit.')); return; }
  const L = mx.limits;
  const changed = () => { refreshPreview(); refreshDirty(); renderMenuList(); };
  const set = (fn, rerender = false) => e => { fn(e?.target ? e.target.value : e); rerender ? renderMenuEditor() : null; changed(); };

  // Live price preview: what customers see and what the chef keeps.
  const preview = el('div', { class: 'price-preview', 'aria-live': 'polite' });
  function refreshPreview() {
    const p = menuPrice(d);
    preview.replaceChildren(
      el('p', { class: 'pp-label' }, 'Customers see'),
      el('p', { class: 'pp-total' }, `${usd(p.low)}–${usd(p.high)} for two`),
      el('p', { class: 'pp-line' }, `About ${usd(r5(p.low / 2))}–${usd(r5(p.high / 2))} per person, groceries included`),
      el('p', { class: 'pp-label' }, 'You receive for two guests'),
      el('p', { class: 'pp-earn' }, usd(p.earn)),
      el('p', { class: 'pp-line' }, `${usd(p.fee)} chef fee${p.supplies ? ` + ${usd(p.supplies)} for the items you bring` : ''}. Each extra guest adds ${usd(Number(d.pricing.perExtraGuest) || 0)}.`));
  }

  const status = el('p', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
  function refreshDirty() { status.textContent = menuDirty() ? 'Unsaved changes' : ''; status.className = `save-state${menuDirty() ? ' is-dirty' : ''}`; }

  // Courses
  const courses = el('ol', { class: 'edit-courses' }, d.courses.map((c, i) => el('li', {},
    el('input', { class: 'c-course', value: c.course, 'aria-label': `Course ${i + 1} label`, placeholder: 'To start', oninput: set(v => { c.course = v; }) }),
    el('input', { class: 'c-dish', value: c.dish, 'aria-label': `Course ${i + 1} dish`, placeholder: 'Dish name', oninput: set(v => { c.dish = v; }) }),
    el('textarea', { class: 'c-detail', rows: '2', 'aria-label': `Course ${i + 1} description`, placeholder: 'What makes it good, in a sentence', oninput: set(v => { c.detail = v; }) }, c.detail),
    el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: set(() => d.courses.splice(i, 1), true), 'aria-label': `Remove course ${i + 1}` }, 'Remove'))));
  const addCourse = d.courses.length < L.maxCourses ? el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: set(() => d.courses.push({ course: '', dish: '', detail: '' }), true) }, 'Add a course') : el('p', { class: 'hint' }, `That's the most courses a dinner can have (${L.maxCourses}).`);

  // Ingredients
  const unitList = el('datalist', { id: 'unit-list' }, mx.units.map(u => el('option', { value: u })));
  const ingRows = d.ingredients.map((g, i) => el('tr', { class: g.suppliedBy === 'chef' ? 'is-chef' : '' },
    el('td', {}, el('input', { value: g.item, 'aria-label': 'Ingredient', oninput: set(v => { g.item = v; }) })),
    el('td', {}, el('input', { class: 'qty', inputmode: 'decimal', value: g.qty, 'aria-label': `Quantity of ${g.item}`, oninput: set(v => { g.qty = v; }) })),
    el('td', {}, el('input', { class: 'unit', list: 'unit-list', value: g.unit, 'aria-label': `Unit for ${g.item}`, oninput: set(v => { g.unit = v; }) })),
    el('td', {}, (() => { const sel = el('select', { 'aria-label': `Who buys ${g.item}`, onchange: set(v => { g.suppliedBy = v; if (v === 'chef' && g.chefPrice == null) g.chefPrice = 0; }, true) },
      el('option', { value: 'customer' }, 'Customer buys'), el('option', { value: 'chef' }, 'I bring it')); sel.value = g.suppliedBy; return sel; })()),
    el('td', {}, g.suppliedBy === 'chef' ? moneyInput(g.chefPrice, v => { g.chefPrice = v; changed(); }, { class: 'price', 'aria-label': `Your price for ${g.item}` }) : el('span', { class: 'none' }, '—')),
    el('td', {}, el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: set(() => d.ingredients.splice(i, 1), true), 'aria-label': `Remove ${g.item}` }, 'Remove'))));
  const ingTable = el('table', { class: 'ing-table' },
    el('thead', {}, el('tr', {}, ['Ingredient (for two guests)', 'Qty', 'Unit', 'Who buys it', 'Your price', ''].map(h => el('th', { scope: 'col' }, h)))),
    el('tbody', {}, ingRows));

  const hasGrill = d.requires?.includes('grill');
  const activeBox = el('input', { type: 'checkbox', checked: d.active, onchange: e => { d.active = e.target.checked; changed(); } });
  const grillBox = el('input', { type: 'checkbox', checked: hasGrill, onchange: e => { d.requires = e.target.checked ? ['grill'] : []; changed(); } });

  const saveBtn = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Save menu');
  const form = el('form', { class: 'menu-form', novalidate: true, onsubmit: async e => {
    e.preventDefault();
    saveBtn.disabled = true; status.textContent = 'Saving…'; status.className = 'save-state';
    try {
      const payload = { ...d, contains: String(d.containsText ?? d.contains.join(', ')).split(',').map(s => s.trim()).filter(Boolean) };
      delete payload.containsText;
      const { menu } = await api(`/api/desk/menus/${d.id}`, { method: 'PUT', body: JSON.stringify(payload) });
      const i = mx.menus.findIndex(m => m.id === d.id);
      mx.menus[i] = { ...mx.menus[i], ...menu };
      pickMenu(d.id, true);
      toast(`Saved ${menu.name}`);
    } catch (error) {
      if (error.message !== 'Unauthorized') { status.textContent = error.message; status.className = 'save-state is-error'; }
    } finally { saveBtn.disabled = false; }
  } },
    el('header', { class: 'menu-form-head' },
      el('div', {}, el('h2', {}, d.name || 'Untitled menu'), el('p', { class: 'hint' }, d.cuisine || '')),
      el('div', { class: 'head-actions' },
        el('button', { type: 'button', class: 'btn btn-quiet', onclick: async () => {
          if (menuDirty() && !window.confirm('Duplicate without saving your changes first?')) return;
          try { const { menu } = await api(`/api/desk/menus/${d.id}/duplicate`, { method: 'POST', body: '{}' }); toast(`Made a hidden copy: ${menu.name}`); await loadMenus(menu.id); }
          catch (error) { if (error.message !== 'Unauthorized') toast(error.message); }
        } }, 'Duplicate'))),
    el('div', { class: 'menu-grid-edit' },
      el('div', { class: 'menu-main' },
        el('section', { class: 'edit-block' }, el('h3', {}, 'On your page'),
          field('Menu name', el('input', { value: d.name, maxlength: '60', oninput: set(v => { d.name = v; }) })),
          el('div', { class: 'pair' },
            field('Cuisine', el('input', { value: d.cuisine, maxlength: '40', placeholder: 'Northern Italian', oninput: set(v => { d.cuisine = v; }) })),
            field('One-line description', el('input', { value: d.tagline, maxlength: '120', oninput: set(v => { d.tagline = v; }) }))),
          el('label', { class: 'check' }, activeBox, el('span', {}, 'Show this menu on my booking page')),
          el('label', { class: 'check' }, grillBox, el('span', {}, 'Customers need a gas or pellet grill for this menu'))),
        el('section', { class: 'edit-block' }, el('h3', {}, 'Courses'), courses, addCourse),
        el('section', { class: 'edit-block' }, el('h3', {}, 'Ingredients'),
          el('p', { class: 'hint' }, 'Customers buy their groceries at their own store. Mark the specialty items you bring; your price for them is added to what customers pay you.'),
          unitList, el('div', { class: 'table-wrap' }, ingTable),
          el('button', { type: 'button', class: 'btn btn-quiet btn-small', onclick: set(() => d.ingredients.push({ item: '', qty: 1, unit: 'each', suppliedBy: 'customer' }), true) }, 'Add an ingredient'),
          field('Contains (allergens, separated by commas)', el('input', { value: d.containsText ?? d.contains.join(', '), oninput: set(v => { d.containsText = v; }) })))),
      el('aside', { class: 'menu-side' },
        el('section', { class: 'edit-block' }, el('h3', {}, 'Prices'),
          field('Your fee for two guests', moneyInput(d.pricing.chefFeeForTwo, v => { d.pricing.chefFeeForTwo = v; changed(); }), `Between ${usd(L.chefFeeForTwo.min)} and ${usd(L.chefFeeForTwo.max)}.`),
          field('Each extra guest', moneyInput(d.pricing.perExtraGuest, v => { d.pricing.perExtraGuest = v; changed(); })),
          el('p', { class: 'field-label' }, 'Grocery estimate for two'),
          el('div', { class: 'pair' },
            field('Low', moneyInput(d.groceryEstimateForTwo.low, v => { d.groceryEstimateForTwo.low = v; changed(); })),
            field('High', moneyInput(d.groceryEstimateForTwo.high, v => { d.groceryEstimateForTwo.high = v; changed(); }))),
          el('div', { class: 'pair' },
            field('Fewest guests', el('input', { type: 'number', min: String(L.minGuests), max: String(L.maxGuests), value: d.minGuests, oninput: set(v => { d.minGuests = Number(v); }) })),
            field('Most guests', el('input', { type: 'number', min: String(L.minGuests), max: String(L.maxGuests), value: d.maxGuests, oninput: set(v => { d.maxGuests = Number(v); }) }), `Up to ${L.maxGuests}, the most one chef can serve well at home.`)),
          preview),
        el('div', { class: 'save-row sticky-save' }, saveBtn, status))));
  box.replaceChildren(form);
  refreshPreview(); refreshDirty();
}

// ----- Settings -----
function renderSettings() {
  const c = state.chef;
  if (!c) return;
  const b = c.settings, L = c.limits;
  const draft = { booking: { ...b }, services: { ...c.services }, branding: { ...c.branding }, intro: c.intro, serviceArea: c.serviceArea };
  const num = (label, key, min, max, hint) => field(label, el('input', { type: 'number', min: String(min), max: String(max), value: draft.booking[key], oninput: e => { draft.booking[key] = Number(e.target.value); } }), hint);
  const status = el('p', { class: 'save-state', role: 'status', 'aria-live': 'polite' });
  const swatches = el('div', { class: 'swatches', role: 'radiogroup', 'aria-label': 'Accent color' }, c.accents.map(a => {
    const input = el('input', { type: 'radio', name: 'accent', value: a, checked: draft.branding.accent === a, onchange: () => { draft.branding.accent = a; }, 'aria-label': `Accent ${a}` });
    const sw = el('label', { class: 'swatch' }, input, el('span', { 'aria-hidden': 'true' }));
    sw.style.setProperty('--sw', a);
    return sw;
  }));
  const services = Object.entries(c.platformServices).map(([key, svc]) => el('label', { class: `service${svc.live ? '' : ' is-soon'}` },
    el('input', { type: 'checkbox', checked: Boolean(draft.services[key]), disabled: !svc.live, onchange: e => { draft.services[key] = e.target.checked; } }),
    el('span', {}, el('strong', {}, svc.label), el('span', { class: 'hint' }, svc.live ? svc.description : `${svc.description} Coming soon.`))));
  const save = el('button', { class: 'btn btn-primary', type: 'submit' }, 'Save settings');
  const form = $('#settings-form');
  form.onsubmit = async e => {
    e.preventDefault();
    save.disabled = true; status.textContent = 'Saving…'; status.className = 'save-state';
    try {
      const { chef } = await api('/api/desk/settings', { method: 'PUT', body: JSON.stringify(draft) });
      state.chef = chef; renderSettings(); toast('Settings saved');
    } catch (error) { if (error.message !== 'Unauthorized') { status.textContent = error.message; status.className = 'save-state is-error'; } }
    finally { save.disabled = false; }
  };
  form.replaceChildren(
    el('section', { class: 'edit-block' }, el('h3', {}, 'Your booking page'),
      field('Headline', el('input', { value: draft.branding.tagline, maxlength: '70', oninput: e => { draft.branding.tagline = e.target.value; } }), 'The first thing customers read, in your own words.'),
      field('About you', el('textarea', { rows: '3', maxlength: '280', oninput: e => { draft.intro = e.target.value; } }, draft.intro), 'A sentence or two: where you trained, how you cook.'),
      field('Where you cook', el('input', { value: draft.serviceArea, maxlength: '80', placeholder: 'Mesa, Gilbert and Tempe', oninput: e => { draft.serviceArea = e.target.value; } })),
      el('p', { class: 'field-label' }, 'Accent color'), swatches,
      el('a', { class: 'btn btn-quiet btn-small', href: `/c/${c.slug}`, target: '_blank', rel: 'noopener' }, 'View my booking page')),
    el('section', { class: 'edit-block' }, el('h3', {}, 'Bookings'),
      el('div', { class: 'pair' },
        num('How far ahead customers can book (days)', 'windowDays', 7, L.booking.maxWindowDays, '30 is about a month. Up to a year.'),
        num('Soonest booking (days from today)', 'minLeadDays', L.booking.minLeadDays, 60, `At least ${L.booking.minLeadDays}, so groceries arrive two days early.`)),
      el('div', { class: 'pair' },
        num('Fewest guests', 'minGuests', L.dinner.minGuests, L.dinner.maxGuests),
        num('Most guests', 'maxGuests', L.dinner.minGuests, L.dinner.maxGuests, `Up to ${L.dinner.maxGuests}.`)),
      num('Dinners per day', 'maxDinnersPerDay', 1, L.dinner.maxDinnersPerDay)),
    el('section', { class: 'edit-block' }, el('h3', {}, 'Services'), el('div', { class: 'services' }, services)),
    el('div', { class: 'save-row' }, save, status));
}
