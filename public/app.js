const cards = document.querySelector('#menu-cards');
const select = document.querySelector('select[name="menuId"]');
const form = document.querySelector('#request-form');
const status = document.querySelector('#form-status');
const date = document.querySelector('input[name="eventDate"]');
date.min = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

fetch('/api/menus').then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(({ menus }) => {
  menus.forEach((menu, index) => {
    const card = document.createElement('article');
    card.className = 'menu-card';
    const eyebrow = document.createElement('span'); eyebrow.className = 'menu-index'; eyebrow.textContent = `OPTION 0${index + 1}`;
    const title = document.createElement('h3'); title.textContent = menu.name;
    const detail = document.createElement('p'); detail.textContent = menu.detail;
    const note = document.createElement('small'); note.textContent = menu.note;
    const link = document.createElement('a'); link.href = '#request'; link.textContent = 'Ask about this dinner';
    link.addEventListener('click', () => { select.value = menu.id; });
    card.append(eyebrow, title, detail, note, link); cards.append(card);
    const option = document.createElement('option'); option.value = menu.id; option.textContent = menu.name; select.append(option);
  });
}).catch(() => { cards.textContent = 'Menus are temporarily unavailable. Please try again later.'; });

form.addEventListener('submit', async event => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true; status.textContent = 'Sending your request…'; status.className = 'form-status';
  const data = Object.fromEntries(new FormData(form).entries());
  try {
    const response = await fetch('/api/requests', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Please try again.');
    status.textContent = `Received! Your reference is ${result.id}. We’ll follow up; your date is not confirmed yet.`;
    status.classList.add('success'); form.reset();
  } catch (error) { status.textContent = error.message; status.classList.add('error'); }
  finally { submit.disabled = false; }
});
