/*
 * I declare that this code was written by me.
 * I will not copy or allow others to copy my code.
 * I understand that copying code is considered as plagiarism.
 *
 * Student Name: Daniel Cheong
 * Student ID: 25033520
 * Class: C372-004
 * Date created: 26/11/2026
 */
const pool = require('../config/db');

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// Look up the trusted price of each card from the services table.
// cards: [{ card_name, card_language, service_id }]
// callback(err, pricedItems | null)  -> null when a service is missing or inactive
function priceCards(conn, cards, callback) {
  const ids = [...new Set(cards.map(c => c.service_id))];
  conn.query(
    'SELECT service_id, name, price_en, price_jp FROM services WHERE is_active = 1 AND service_id IN (?)',
    [ids],
    (err, rows) => {
      if (err) return callback(err);
      const byId = new Map(rows.map(r => [r.service_id, r]));
      const items = [];
      for (const card of cards) {
        const service = byId.get(card.service_id);
        if (!service) return callback(null, null);
        const unitPrice = Number(card.card_language === 'JP' ? service.price_jp : service.price_en);
        items.push({ ...card, service_name: service.name, unit_price: unitPrice });
      }
      callback(null, items);
    }
  );
}

// Used by the summary page (no database writes)
function previewBooking(cards, callback) {
  priceCards(pool, cards, (err, items) => {
    if (err || !items) return callback(err, null);
    const total = items.reduce((sum, i) => sum + i.unit_price, 0);
    callback(null, { items, total });
  });
}

// Create the booking, its cards (with job numbers) and a PENDING payment
// in ONE transaction. Prices are read from the database again here, so
// nothing the browser sends can change the amount.
// callback(err, { bookingRef } | null)
function createBooking(userId, cards, callback) {
  pool.getConnection((connErr, conn) => {
    if (connErr) return callback(connErr);

    const done = (err, result) => { conn.release(); callback(err, result); };
    const rollback = (err, result) => conn.rollback(() => done(err, result));

    conn.beginTransaction(txErr => {
      if (txErr) return done(txErr);

      priceCards(conn, cards, (priceErr, items) => {
        if (priceErr) return rollback(priceErr);
        if (!items) return rollback(null, null);

        const total = items.reduce((sum, i) => sum + i.unit_price, 0).toFixed(2);

        conn.query(
          'INSERT INTO bookings (user_id, total_amount, status, risk_ack_at) VALUES (?, ?, \'AWAITING_PAYMENT\', NOW())',
          [userId, total],
          (bookErr, bookRes) => {
            if (bookErr) return rollback(bookErr);
            const bookingId = bookRes.insertId;
            const bookingRef = 'BK-' + String(bookingId).padStart(6, '0');

            conn.query('UPDATE bookings SET booking_ref = ? WHERE booking_id = ?', [bookingRef, bookingId], refErr => {
              if (refErr) return rollback(refErr);

              // Reserve job numbers for this month. The row lock stops two
              // bookings from getting the same number at the same time.
              const now = new Date();
              const period = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
              const prefix = `${now.getFullYear()}-${MONTHS[now.getMonth()]}-`;

              conn.query('INSERT IGNORE INTO job_counters (period, last_no) VALUES (?, 0)', [period], ctrErr => {
                if (ctrErr) return rollback(ctrErr);
                conn.query('SELECT last_no FROM job_counters WHERE period = ? FOR UPDATE', [period], (lockErr, ctrRows) => {
                  if (lockErr) return rollback(lockErr);
                  const start = ctrRows[0].last_no;

                  conn.query('UPDATE job_counters SET last_no = ? WHERE period = ?', [start + items.length, period], updErr => {
                    if (updErr) return rollback(updErr);

                    const itemRows = items.map((it, idx) => [
                      prefix + String(start + idx + 1).padStart(3, '0'),
                      bookingId, it.service_id, it.card_name, it.card_language, it.unit_price.toFixed(2)
                    ]);

                    conn.query(
                      'INSERT INTO booking_items (job_no, booking_id, service_id, card_name, card_language, unit_price) VALUES ?',
                      [itemRows],
                      itemErr => {
                        if (itemErr) return rollback(itemErr);

                        conn.query(
                          'INSERT INTO payments (booking_id, payment_type, amount, status) VALUES (?, \'BOOKING\', ?, \'PENDING\')',
                          [bookingId, total],
                          payErr => {
                            if (payErr) return rollback(payErr);
                            conn.commit(commitErr => {
                              if (commitErr) return rollback(commitErr);
                              done(null, { bookingRef });
                            });
                          }
                        );
                      }
                    );
                  });
                });
              });
            });
          }
        );
      });
    });
  });
}

function getBookingsByUser(userId, callback) {
  const sql = `
    SELECT b.booking_ref, b.total_amount, b.status, b.created_at,
           COUNT(i.item_id) AS card_count,
           (SELECT p.status FROM payments p WHERE p.booking_id = b.booking_id
             ORDER BY p.payment_id DESC LIMIT 1) AS payment_status
    FROM bookings b
    JOIN booking_items i ON i.booking_id = b.booking_id
    WHERE b.user_id = ?
    GROUP BY b.booking_id
    ORDER BY b.created_at DESC, b.booking_id DESC`;
  pool.query(sql, [userId], callback);
}

// Loads one booking with its cards and payments.
// Customers only get their own booking (userId set); admins pass userId = null.
function getBookingDetail(bookingRef, userId, callback) {
  const params = [bookingRef];
  let sql = `
    SELECT b.booking_id, b.booking_ref, b.total_amount, b.status, b.risk_ack_at, b.created_at,
           u.name AS customer_name, u.email AS customer_email
    FROM bookings b JOIN users u ON u.user_id = b.user_id
    WHERE b.booking_ref = ?`;
  if (userId !== null) { sql += ' AND b.user_id = ?'; params.push(userId); }

  pool.query(sql, params, (err, rows) => {
    if (err) return callback(err);
    if (!rows.length) return callback(null, null);
    const booking = rows[0];

    pool.query(
      `SELECT i.job_no, i.card_name, i.card_language, i.unit_price, i.item_status, s.name AS service_name, s.turnaround
       FROM booking_items i JOIN services s ON s.service_id = i.service_id
       WHERE i.booking_id = ? ORDER BY i.item_id`,
      [booking.booking_id],
      (itemErr, items) => {
        if (itemErr) return callback(itemErr);
        pool.query(
          `SELECT payment_id, payment_type, method, provider_ref, amount, status, failure_reason, paid_at, created_at
           FROM payments WHERE booking_id = ? ORDER BY payment_id`,
          [booking.booking_id],
          (payErr, payments) => {
            if (payErr) return callback(payErr);
            callback(null, { ...booking, items, payments });
          }
        );
      }
    );
  });
}

function getAllBookings(callback) {
  const sql = `
    SELECT b.booking_ref, b.total_amount, b.status, b.created_at, u.name AS customer_name,
           COUNT(i.item_id) AS card_count,
           (SELECT p.status FROM payments p WHERE p.booking_id = b.booking_id
             ORDER BY p.payment_id DESC LIMIT 1) AS payment_status
    FROM bookings b
    JOIN users u ON u.user_id = b.user_id
    JOIN booking_items i ON i.booking_id = b.booking_id
    GROUP BY b.booking_id
    ORDER BY b.created_at DESC, b.booking_id DESC`;
  pool.query(sql, callback);
}

module.exports = { previewBooking, createBooking, getBookingsByUser, getBookingDetail, getAllBookings };
