# Date Night Dinners

An initial full-stack website for private-chef dinner requests. The public site explains the service and takes requests. An authenticated request desk tracks follow-up status. Grocery orders and payments are handled outside this initial release.

## Run locally

Requires Node.js 22.9 or newer. Settings are read from a `.env` file if one exists; copy `.env.example` to `.env` to start. No third-party packages are needed.

```bash
ADMIN_TOKEN="replace-with-a-long-random-value" npm start
```

Open `http://localhost:3000` for the customer site and `http://localhost:3000/admin.html` for the request desk. The admin token is supplied to the server as an environment variable; do not put it in Git. Requests are stored in `data/dnd.sqlite`, which is ignored by Git. The request desk holds its token only in memory for that tab and clears it on refresh.

Run `npm test` for the API, admin desk and email tests.

## Owner settings and menus

- `config/business.js`: business name, chef name, booking window (how far ahead customers can book; default 30 days), minimum lead time, grocery delivery days before dinner (2), guest limits. A new owner edits this file. `BOOKING_WINDOW_DAYS` and `BOOKING_MIN_LEAD_DAYS` in `.env` override it.
- `config/menus.js`: the menus. Each ingredient is marked `customer` (on the customer's grocery list, bought at their own store) or `chef` (the chef brings it and it is billed through the business). Menus can require equipment; the steak dinner requires a gas or pellet grill. Prices and quantities are samples.
- `booking.js`: the single place prices, grocery lists and booking dates are calculated. The grocery delivery date is dinner date minus the delivery days, and is stored with each request for the chef's calendar.
- `GET /api/menus` returns the public catalog; `GET /api/quote?menu=steakhouse&guests=4` returns a price.

## Chef calendar

- The chef blocks out unavailable dates in the request desk's **Calendar** view. Customers can't request blocked or fully booked dates, and the request form says so as soon as a date is picked.
- Only **confirmed** dinners hold a date (`maxDinnersPerDay`, default 1). Confirming a request that clashes with a block or another confirmed dinner is refused, and so is blocking a date that has a confirmed dinner.
- Each confirmed dinner puts two events on the chef's own calendar through a subscription feed at `/calendar.ics?key=CALENDAR_FEED_TOKEN`: **Groceries arrive** on the delivery date (the calendar trigger) and the **dinner** itself, timed from the confirmed arrival time and the menu's cooking hours.
- `GET /api/availability` lists unavailable dates in the booking window, with no customer details.

## Email alerts

When a request comes in, the server emails an alert to `OWNER_EMAIL` with every detail of the request and a link to the request desk. Replying to the alert replies to the customer. A confirmation for the customer is also prepared; with `CUSTOMER_EMAILS=test` (the default) it goes to `OWNER_EMAIL` instead, with the customer's address in the subject, so nothing reaches customers while testing.

With `EMAIL_TRANSPORT=log` (the default) emails are printed to the server log instead of sent. To send real email, set `EMAIL_TRANSPORT` to `resend` or `postmark` and fill in `EMAIL_FROM` and `EMAIL_API_KEY`. See `.env.example` for every setting. A failed email is logged and never blocks a customer's request from being saved.

## Current scope

- Responsive public pages for the experience, planning options, grocery process, and request form.
- Server-validated request intake and SQLite persistence.
- Admin request desk, protected by an environment token: filter by status, search by name, email, phone or ZIP, sort by dinner date or newest request, and open a request to see contact links, dietary and kitchen notes, and the customer's message.
- For each request the operator can set the status (new, contacted, quoted, confirmed, closed), a chef service quote, a confirmed arrival time, and private notes. Requests with dietary needs are flagged in the list.
- Databases from the first build are upgraded automatically when the server starts; no requests are lost.
- Email alerts for new requests (see above).
- No payment collection, calendar reservation, grocery integration, or live public deployment yet. A request is explicitly unconfirmed until a chef responds.

Before a public launch, configure HTTPS, a durable hosted database, privacy policy, real chef/service-area details, a verified email sending domain, rate limiting and abuse protection, and appropriate account-based admin authentication. Do not deploy with the demo token or a temporary filesystem for customer data.
