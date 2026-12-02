# Post Pack Clarity – Card Restoration Booking & Payment Platform (C372 FA)

Daniel Cheong · 25033520 · C372-004

A web app for a trading-card restoration shop. Customers choose a restoration
service for each card, see a booking summary with a server-calculated price,
and confirm a booking. Each confirmed booking gets a reference, monthly job
numbers for every card, and a **pending** payment record. Payment-provider
integration comes in a later milestone; **no real payments are processed**.

## Milestone 1 – what works

| Feature | Route(s) |
|---|---|
| Sign up / log in / log out (customer and admin roles) | `/signup`, `/login`, `/logout` |
| Services and prices from the database (EN/JP pricing for Whites) | `GET /services` |
| Add cards and choose a service for each | `GET /bookings/new`, `POST /bookings/summary` |
| Booking summary with server-side prices and risk notice | `GET /bookings/summary` |
| Confirm booking → booking + cards + PENDING payment in one transaction | `POST /bookings` |
| Customer booking list and detail (own bookings only) | `GET /bookings`, `GET /bookings/:ref` |
| Admin view of all bookings | `GET /admin/bookings` |

Planned next: card and PayNow-style payment (APPROVED / PENDING / DECLINED),
extra charges, refunds, buybacks, before/after photos, fraud flags, payment dashboard.

## Run it

1. `npm install`
2. Run `db.sql` in MySQL Workbench (creates the `cardrestore` database with test data).
3. Copy `.env.example` to `.env` and set your MySQL password and a session secret.
4. `node app.js`, then open http://localhost:3000

Test logins (test data only):

| Email | Password | Role |
|---|---|---|
| admin@ppc.test | admin123 | admin |
| amy@test.com | user123 | customer |
| ben@test.com | user123 | customer |

## Security controls in this milestone

- Prices come only from the `services` table; the form never sends a price, and prices are re-read inside the booking transaction.
- Customers can only see their own bookings (`WHERE user_id = ?`); admin pages check the role.
- Passwords are hashed with salted scrypt; the session ID is regenerated on login.
- Database password and session secret are kept in `.env` (not committed).
- All SQL uses parameterised queries.
