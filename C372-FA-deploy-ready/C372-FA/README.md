# Post Pack Clarity – Card Restoration Booking & Payment Platform (C372 FA)

Daniel Cheong · 25033520 · C372-004

A web app for a trading-card restoration shop. Customers choose a restoration
service for each card, see a booking summary with a server-calculated price,
and confirm a booking. Each confirmed booking gets a reference, monthly job
numbers for every card, and a **pending** payment record. Payment-provider
integration comes in a later milestone; **no real payments are processed**.

## Features

| Feature | Route(s) |
|---|---|
| Sign up / log in / log out (customer and admin roles) | `/signup`, `/login`, `/logout` |
| Services and prices from the database (EN/JP pricing for Whites) | `GET /services` |
| Add cards and choose a service for each | `GET /bookings/new`, `POST /bookings/summary` |
| Booking summary with server-side prices and risk notice | `GET /bookings/summary` |
| Confirm booking → booking + cards + PENDING payment in one transaction | `POST /bookings` |
| Pay with Stripe Checkout (card or PayNow QR), amount from the database | `POST /bookings/:ref/pay` |
| Return from Stripe (shows saved status) / cancel (closes the attempt) | `GET /payments/success`, `GET /payments/cancel` |
| Verified Stripe webhook sets APPROVED / PENDING / DECLINED / CANCELLED | `POST /payments/webhook` |
| Customer bookings, booking detail and payment history | `GET /bookings`, `GET /bookings/:ref`, `GET /payments` |
| Admin view of all bookings | `GET /admin/bookings` |
| Admin payment dashboard (gross, refunds, net, success rate, by method/status, 7-day chart, alerts) | `GET /admin/dashboard` |
| Admin list of all payment attempts with status/method filters | `GET /admin/payments` |
| Admin full or partial refund through Stripe (from the booking page) | `POST /admin/payments/:id/refund` |
| Fraud & monitoring flags with staff review (clear / confirm) | `GET /admin/fraud`, `POST /admin/fraud/:id/review` |

### Payment outcomes

| Stripe event | Payment status | Booking status |
|---|---|---|
| `checkout.session.completed` (paid, e.g. card) | APPROVED | PAID |
| `checkout.session.completed` (unpaid, e.g. PayNow waiting) | PENDING | AWAITING_PAYMENT |
| `checkout.session.async_payment_succeeded` | APPROVED | PAID |
| `checkout.session.async_payment_failed` | DECLINED | AWAITING_PAYMENT |
| `payment_intent.payment_failed` (card declined) | stays PENDING, reason saved | AWAITING_PAYMENT |
| `checkout.session.expired` / customer cancels | DECLINED if a card was declined, else CANCELLED | AWAITING_PAYMENT |

Each checkout is a separate payment attempt (row in `payments`). Every webhook event is logged once in `payment_events`; a re-delivered event is ignored.

### Refunds

| Step | Result |
|---|---|
| Staff enters amount + reason on an APPROVED payment | `refunds` row created PENDING with the payment row locked; amount must be ≤ refundable balance |
| Stripe `refunds.create` (idempotency key `refund-<id>`) succeeds | refund SUCCEEDED; payment PARTIALLY_REFUNDED, or REFUNDED (booking + cards REFUNDED) when fully refunded |
| Stripe returns `pending` | refund PENDING; `refund.updated` webhook finishes it later |
| Stripe rejects the request | refund FAILED with the reason; the amount is released |

### Fraud & monitoring rules

| Rule | Trigger | Action |
|---|---|---|
| REPEATED_DECLINES | 3+ failed attempts by one customer in 60 min | Flag + customer's payments paused until staff clear it |
| AMOUNT_MISMATCH | Stripe's paid amount ≠ booking total | Payment not accepted + flag |
| HIGH_VALUE | Approved payment ≥ S$500 | Flag only (check cards at drop-off) |

Limits can be changed with `FRAUD_DECLINE_LIMIT`, `FRAUD_WINDOW_MINUTES` and `FRAUD_HIGH_VALUE` in `.env`.

## Run it

1. `npm install`
2. Run `db.sql` in MySQL Workbench (creates the `cardrestore` database with test data).
   Already have the Phase 1 database? Run `db_phase2.sql` instead to add the new tables without losing data.
3. Copy `.env.example` to `.env` and set your MySQL password, a session secret and your Stripe **test** keys.
   For webhooks during development, run `ngrok http 3000`, set `APP_BASE_URL` to the ngrok URL and register
   `<ngrok URL>/payments/webhook` in Stripe (events: all `checkout.session.*`, `payment_intent.payment_failed`,
   `refund.created`, `refund.updated`, `refund.failed`).
4. `node app.js`, then open http://localhost:3000

Test logins (test data only):

| Email | Password | Role |
|---|---|---|
| admin@ppc.test | admin123 | admin |
| amy@test.com | user123 | customer |
| ben@test.com | user123 | customer |

## Security controls

- Prices come only from the `services` table; the form never sends a price, and prices are re-read inside the booking transaction.
- Customers can only see their own bookings (`WHERE user_id = ?`); admin pages check the role.
- The Stripe webhook is verified with the signing secret before anything is updated; the amount Stripe reports must match the booking.
- Passwords are hashed with salted scrypt; the session ID is regenerated on login.
- Database password and session secret are kept in `.env` (not committed).
- All SQL uses parameterised queries; admin filters only accept values from a fixed list.
- Refunds: staff only, amount validated on the server and capped by the refundable balance inside a locked transaction, Stripe idempotency key per refund.
- Fraud rules run inside the same database transaction as the webhook update, so a flag can never be missed.
