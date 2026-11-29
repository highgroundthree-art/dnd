// Outgoing email for DND. No third-party packages: providers are called over HTTPS with fetch.
//
// EMAIL_TRANSPORT  log (default) | resend | postmark
// EMAIL_FROM       sender, e.g. "Date Night Dinners <hello@example.com>" (required for resend/postmark)
// EMAIL_API_KEY    provider API key (required for resend/postmark)
// EMAIL_TEST_INBOX while testing: every email (alerts and customer copies) goes here instead.
//                  (OWNER_EMAIL is accepted as the old name.) Leave empty in production:
//                  alerts then go to each chef's own email.
// CUSTOMER_EMAILS  test (default): customer confirmations go to the test inbox (or the chef), marked as a test
//                  on: customer confirmations go to the customer
//                  off: no customer confirmations
// SITE_URL         public address of the site, used for the request desk link (default http://localhost:3000)

const providers = {
  async resend({ apiKey, from }, msg) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html, reply_to: msg.replyTo })
    });
    if (!res.ok) throw new Error(`Resend refused the email (${res.status}): ${(await res.text()).slice(0, 300)}`);
  },
  async postmark({ apiKey, from }, msg) {
    const res = await fetch('https://api.postmarkapp.com/email', {
      method: 'POST',
      headers: { 'X-Postmark-Server-Token': apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ From: from, To: msg.to, Subject: msg.subject, TextBody: msg.text, HtmlBody: msg.html, ReplyTo: msg.replyTo, MessageStream: 'outbound' })
    });
    if (!res.ok) throw new Error(`Postmark refused the email (${res.status}): ${(await res.text()).slice(0, 300)}`);
  }
};

export function emailConfig(env = process.env) {
  const transport = (env.EMAIL_TRANSPORT || 'log').toLowerCase();
  const customerEmails = (env.CUSTOMER_EMAILS || 'test').toLowerCase();
  const config = {
    transport,
    from: env.EMAIL_FROM || '',
    apiKey: env.EMAIL_API_KEY || '',
    testInbox: env.EMAIL_TEST_INBOX || env.OWNER_EMAIL || '',
    customerEmails: ['test', 'on', 'off'].includes(customerEmails) ? customerEmails : 'test',
    siteUrl: (env.SITE_URL || 'http://localhost:3000').replace(/\/+$/, '')
  };
  const problems = [];
  if (transport !== 'log' && !providers[transport]) problems.push(`EMAIL_TRANSPORT "${transport}" is not supported; use log, resend or postmark.`);
  if (providers[transport] && !config.apiKey) problems.push('EMAIL_API_KEY is required to send real email.');
  if (providers[transport] && !config.from) problems.push('EMAIL_FROM is required to send real email.');
  config.problems = problems;
  return config;
}

// Returns a mailer with send(message). In log mode, or when real sending is misconfigured,
// messages are printed to the server log instead of sent.
export function createMailer(config = emailConfig(), { log = console } = {}) {
  const real = providers[config.transport] && config.apiKey && config.from;
  for (const problem of config.problems) log.warn(`[email] ${problem}`);
  return {
    config,
    async send(msg) {
      if (!msg.to) { log.warn(`[email] Skipped "${msg.subject}": no recipient.`); return { skipped: true }; }
      if (!real) {
        log.info(`[email] Not sent (log mode). To: ${msg.to}\nSubject: ${msg.subject}\n\n${msg.text}\n[email] end`);
        return { logged: true };
      }
      await providers[config.transport](config, msg);
      return { sent: true };
    }
  };
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const longDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))); };
const shortDate = iso => { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d))); };

function render(title, rows, paragraphs) {
  const text = [
    title, '',
    ...paragraphs.filter(p => p.before).flatMap(p => [p.text, '']),
    ...rows.map(([k, v]) => `${k}: ${v || '(none)'}`),
    ...paragraphs.filter(p => !p.before).flatMap(p => ['', p.text])
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;background:#ecebe4;font-family:Georgia,serif;color:#1d2320">
<div style="max-width:560px;margin:0 auto;padding:28px 20px">
<p style="font-size:22px;letter-spacing:-1px;margin:0 0 18px">D<span style="color:#a8643f">&middot;</span>N<span style="color:#a8643f">&middot;</span>D</p>
<div style="background:#fbfaf6;border:1px solid #cfccc1;padding:24px">
<h1 style="font-weight:400;font-size:24px;margin:0 0 14px">${esc(title)}</h1>
${paragraphs.filter(p => p.before).map(p => `<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;margin:0 0 14px">${p.html ?? esc(p.text)}</p>`).join('')}
<table style="font-family:Arial,sans-serif;font-size:15px;border-collapse:collapse;width:100%">
${rows.map(([k, v]) => `<tr><td style="padding:6px 14px 6px 0;color:#4a524d;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:6px 0;white-space:pre-wrap">${esc(v || '—')}</td></tr>`).join('')}
</table>
${paragraphs.filter(p => !p.before).map(p => `<p style="font-family:Arial,sans-serif;font-size:15px;line-height:1.5;margin:16px 0 0">${p.html ?? esc(p.text)}</p>`).join('')}
</div></div></body></html>`;
  return { text, html };
}

export function ownerAlert(request, { siteUrl }) {
  const desk = `${siteUrl}/admin.html`;
  const rows = [
    ['Name', request.name], ['Dinner date', longDate(request.event_date)], ['Dinner', request.menu_name],
    ['Guests', String(request.guest_count)], ['Occasion', request.occasion], ['ZIP code', request.postal_code],
    ['Email', request.email], ['Phone', request.phone], ['Dietary needs', request.dietary_notes],
    ['Kitchen', request.kitchen_notes], ['Anything else', request.message],
    ...(request.equipment_confirmed ? [['Equipment', `Customer confirmed: ${request.equipment_confirmed.replace('grill', 'gas or pellet grill')}`]] : []),
    ...(request.grocery_delivery_date ? [['Groceries arrive', longDate(request.grocery_delivery_date)]] : []),
    ...(estimateOf(request) ? [['Estimated total', money(estimateOf(request).totalEstimate)]] : []),
    ['Reference', request.id]
  ];
  return {
    subject: `New dinner request: ${request.name}, ${shortDate(request.event_date)}${request.dietary_notes ? ' (dietary notes)' : ''}`,
    replyTo: request.email,
    ...render('New dinner request', rows, [
      { before: true, text: 'A new request just came in from the website. Reply to this email to answer the customer directly.' },
      { text: `Open the request desk: ${desk}`, html: `<a href="${esc(desk)}" style="color:#8a4f30;font-weight:bold">Open the request desk</a>` }
    ])
  };
}

const estimateOf = request => { try { return request.estimate_json ? JSON.parse(request.estimate_json) : null; } catch { return null; } };
const money = r => r.low === r.high ? `$${r.low}` : `$${r.low}–$${r.high}`;

export function customerConfirmation(request, chefInfo) {
  const chef = chefInfo.name;
  const estimate = estimateOf(request);
  const rows = [
    ['Dinner', request.menu_name], ['Date', longDate(request.event_date)], ['Guests', String(request.guest_count)],
    ...(estimate ? [['Estimated total', `${money(estimate.totalEstimate)}, groceries included`]] : []),
    ['Reference', request.id]
  ];
  const delivery = request.grocery_delivery_date
    ? ` Once it is confirmed, you will get your grocery list, timed to arrive ${longDate(request.grocery_delivery_date)}.`
    : ' Once it is confirmed, you will get your grocery list.';
  return {
    subject: `Your ${request.menu_name} dinner request`,
    ...render(`Thanks, ${request.name.split(/\s+/)[0]}.`, rows, [
      { before: true, text: `${chef} is checking the calendar for ${longDate(request.event_date)}.${delivery}` },
      { text: 'Nothing is charged or booked yet. If anything changes, reply to this email.' }
    ])
  };
}

// Builds the emails for a new request and decides who receives each one.
export function requestEmails(request, config, chef) {
  const alertTo = config.testInbox || chef.email;
  const messages = [{ ...ownerAlert(request, config), to: alertTo }];
  const c = customerConfirmation(request, chef);
  if (config.customerEmails === 'on' && !config.testInbox) messages.push({ ...c, to: request.email, replyTo: chef.email });
  else if (config.customerEmails !== 'off') messages.push({ ...c, to: alertTo, subject: `[Test copy for ${request.email}] ${c.subject}` });
  return messages;
}
