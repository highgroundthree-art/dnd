# DND platform

A subscription platform for private chefs. Each chef gets their own booking page, menus and prices, request desk, calendar and calendar feed. The first service is the date-night dinner (a chef cooks and serves in the customer's home). In-home meal prep and meal prep with delivery are defined as separate services, switched off until they launch.

## Demo

```bash
npm run demo
```

Starts a fresh demo (separate `data/demo.sqlite`, reset each run) with Chef Lisa set up: her personalized booking page, sample bookings in her desk, a blocked date range. It prints the addresses, Lisa's sign-in, and the addresses to use from a phone on the same Wi-Fi.

## Run locally

Requires Node.js 22.9 or newer. No third-party packages are needed. Settings are read from a `.env` file if one exists; copy `.env.example` to `.env` to start.

```bash
npm run create-chef -- --name "Lisa" --email lisa@example.com
npm start
```

`create-chef` prints the chef's booking page address and a temporary password (shown once). Then open:

- `http://localhost:3000/c/lisa` for Lisa's booking page (`/` goes to the first chef)
- `http://localhost:3000/admin.html` for the chef desk (sign in with the chef's email and password)

Run `npm test` for the full test suite.

## How control is layered

1. **Platform limits** (`config/platform.js`, set by the platform operator): the services and whether each is live, and hard ceilings such as 12 guests per dinner, 2 dinners per day, price bounds, booking window and minimum lead time. Chefs cannot exceed them.
2. **Chef settings** (stored per chef; starting values in `config/business.js`): menus and prices, guest limits, booking window, lead time, dinners per day, services on or off, branding, blocked dates.
3. **Customer choices**: pick one of the chef's menus, a guest count inside the limits, and an open date. There are no free-form quantities, so an order always fits one chef in a home kitchen.

## Chef accounts and the desk

- Chefs sign in with email and password (stored as salted scrypt hashes). The session is a private cookie (HttpOnly, SameSite=Lax, Secure on https) that lasts 14 days; signing out ends it. Repeated wrong passwords are blocked for 15 minutes.
- Every desk route (`/api/desk/...`) is scoped to the signed-in chef: a chef can't see or change another chef's requests, blocks or calendar.
- The desk has the request list (filters, search, status, quote, arrival time, private notes) and the calendar (month view, block dates).

## Chef controls (desk)

- **Menus and prices:** edit each menu's name, description, courses, chef fee, extra-guest price, grocery estimate, guest limits, grill requirement and allergens. For each ingredient the chef chooses "Customer buys" or "I bring it" and sets their price for items they bring. A live preview shows what customers see and what the chef receives. Menus can be hidden (at least one must show) and duplicated (copies start hidden). Every value is checked against the platform limits on the server.
- **Settings:** headline, about-you text, service area and accent color (from a curated set) for the booking page; booking window, soonest booking, guest limits and dinners per day; services (only launched services can be turned on).

## Menus, pricing and dates

- Each chef's menus are stored in the database. New chefs start with the four sample menus in `config/menus.js` (prices are samples). Each ingredient is `customer` (on the customer's grocery list) or `chef` (the chef brings it; billed through the business). Menus can require equipment; the steak dinner requires a gas or pellet grill.
- `booking.js` is the single place prices, grocery lists and booking dates are calculated. The grocery delivery date (dinner minus 2 days) is stored with each request and is the trigger on the chef's calendar.

## Calendar

- Blocked and fully booked dates can't be requested; the booking form checks the date as soon as it's picked. Only confirmed dinners hold a date. Confirming over a clash, or blocking a date with a confirmed dinner, is refused.
- Each chef has a private feed at `/calendar/<slug>.ics?key=<chef key>`, shown in their desk with a copy button. Google Calendar, Apple Calendar, Outlook and other apps can subscribe to it. It lists **Groceries arrive** on the delivery date and the **dinner** itself for confirmed bookings.

## Email

When a request comes in, the chef gets an alert with every detail; replying goes to the customer. Customers get a confirmation that plays back their choice. With `EMAIL_TEST_INBOX` set, every email goes to that address instead (use while testing). With `EMAIL_TRANSPORT=log` (default) emails are printed rather than sent; set `resend` or `postmark` plus `EMAIL_FROM` and `EMAIL_API_KEY` to send. A failed email never blocks a request.

## Public API (per chef)

- `GET /api/c/<slug>/menus`, `GET /api/c/<slug>/quote?menu=steakhouse&guests=4`, `GET /api/c/<slug>/availability`, `POST /api/c/<slug>/requests`

## Not built yet

Booking payment (Stripe Connect placeholder), chef photo upload, chef sign-up and subscription billing, in-home and off-site prep services, grocery lists to Instacart, the AI dinner guide, spam protection, deployment. Before a public launch: HTTPS, a durable hosted database, privacy policy and terms, a verified email domain, rate limiting on public forms.
