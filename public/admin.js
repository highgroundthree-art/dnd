let token = '';
const form = document.querySelector('#auth');
const list = document.querySelector('#requests');
const status = document.querySelector('#status');
const states = ['new', 'contacted', 'quoted', 'confirmed', 'closed'];
async function load() {
  const response = await fetch('/api/admin/requests', { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(response.status === 401 ? 'That token was not accepted.' : 'Could not load requests.');
  const { requests } = await response.json();
  list.replaceChildren();
  if (!requests.length) { list.textContent = 'No requests yet.'; return; }
  for (const request of requests) {
    const item = document.createElement('article');
    item.style.cssText = 'background:#eee8dc;color:#1f2622;padding:25px;margin:20px 0;overflow-wrap:anywhere';
    const heading = document.createElement('h2'); heading.style.fontSize = '28px'; heading.textContent = `${request.name} · ${request.event_date}`;
    const lines = [
      `Email: ${request.email} · Phone: ${request.phone}`,
      `Guests: ${request.guest_count} · Menu: ${request.menu_id} · ZIP: ${request.postal_code}`,
      `Occasion: ${request.occasion || '—'}`,
      `Dietary: ${request.dietary_notes || '—'}`,
      `Kitchen: ${request.kitchen_notes || '—'}`,
      `Message: ${request.message || '—'}`,
      `Received: ${new Date(request.created_at).toLocaleString()}`
    ];
    item.append(heading);
    lines.forEach(text => { const p = document.createElement('p'); p.textContent = text; item.append(p); });
    const label = document.createElement('label'); label.textContent = 'Status';
    const select = document.createElement('select'); select.style.maxWidth = '250px';
    states.forEach(s => { const opt = document.createElement('option'); opt.value = s; opt.textContent = s; select.append(opt); });
    select.value = request.status;
    select.addEventListener('change', async () => {
      const response = await fetch(`/api/admin/requests/${request.id}`, { method: 'PATCH', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: select.value }) });
      if (!response.ok) { select.value = request.status; status.textContent = 'Could not change status.'; }
      else { request.status = select.value; status.textContent = 'Status saved.'; }
    });
    label.append(select); item.append(label); list.append(item);
  }
}
form.addEventListener('submit', async event => {
  event.preventDefault(); token = document.querySelector('#token').value; document.querySelector('#token').value = '';
  try { await load(); status.textContent = 'Requests loaded.'; } catch (error) { status.textContent = error.message; list.replaceChildren(); token = ''; }
});
