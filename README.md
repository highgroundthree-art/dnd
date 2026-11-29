# Date Night Dinners

An initial full-stack website for private-chef dinner requests. The public site explains the service and takes requests. An authenticated request desk tracks follow-up status. Grocery orders and payments are handled outside this initial release.

## Run locally

Requires Node.js 22 or newer. No third-party packages are needed.

```bash
ADMIN_TOKEN="replace-with-a-long-random-value" npm start
```

Open `http://localhost:3000` for the customer site and `http://localhost:3000/admin.html` for the request desk. The admin token is supplied to the server as an environment variable; do not put it in Git. Requests are stored in `data/dnd.sqlite`, which is ignored by Git. The request desk holds its token only in memory for that tab and clears it on refresh.

Run `npm test` for an API flow test.

## Current scope

- Responsive public pages for the experience, planning options, grocery process, and request form.
- Server-validated request intake and SQLite persistence.
- Admin request desk, protected by an environment token: filter by status, search by name, email, phone or ZIP, sort by dinner date or newest request, and open a request to see contact links, dietary and kitchen notes, and the customer's message.
- For each request the operator can set the status (new, contacted, quoted, confirmed, closed), a chef service quote, a confirmed arrival time, and private notes. Requests with dietary needs are flagged in the list.
- Databases from the first build are upgraded automatically when the server starts; no requests are lost.
- No payment collection, calendar reservation, grocery integration, email delivery, or live public deployment yet. A request is explicitly unconfirmed until a chef responds.

Before a public launch, configure HTTPS, a durable hosted database, privacy policy, real chef/service-area details, email notifications, rate limiting and abuse protection, and appropriate account-based admin authentication. Do not deploy with the demo token or a temporary filesystem for customer data.
