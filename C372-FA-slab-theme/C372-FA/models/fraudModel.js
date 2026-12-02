/*
 * I declare that this code was written by me.
 * I will not copy or allow others to copy my code.
 * I understand that copying code is considered as plagiarism.
 *
 * Student Name: Daniel Cheong
 * Student ID: 25033520
 * Class: C372-004
 * Date created: 02/12/2026
 */
// Fraud and monitoring rules.
// 1. REPEATED_DECLINES - 3 or more failed payment attempts by one customer within 60 minutes
//    (card testing pattern). Raises a flag and PAUSES that customer's payments until staff review it.
// 2. AMOUNT_MISMATCH  - Stripe reports a paid amount that differs from the booking total. The payment
//    is not accepted and a flag is raised.
// 3. HIGH_VALUE       - an approved payment at or above S$500. Flag only (no block) so staff can
//    check the cards on drop-off.
const pool = require('../config/db');

const DECLINE_LIMIT = Number(process.env.FRAUD_DECLINE_LIMIT) || 3;
const WINDOW_MINUTES = Number(process.env.FRAUD_WINDOW_MINUTES) || 60;
const HIGH_VALUE_AMOUNT = Number(process.env.FRAUD_HIGH_VALUE) || 500;
const FAILURE_EVENTS = ['payment_intent.payment_failed', 'checkout.session.async_payment_failed'];

// Insert a flag using the caller's transaction connection.
function raiseFlag(conn, f, callback) {
  conn.query(
    'INSERT INTO fraud_flags (user_id, booking_id, payment_id, rule_code, details) VALUES (?, ?, ?, ?, ?)',
    [f.userId, f.bookingId || null, f.paymentId || null, f.rule, String(f.details).slice(0, 255)],
    (err, res) => (err ? callback(err) : callback(null, { flagId: res.insertId, rule: f.rule }))
  );
}

// Rule 1: count this customer's failed attempts (logged webhook events) in the time window.
// Only one OPEN flag per customer for this rule, so repeated declines do not create duplicates.
function checkRepeatedDeclines(conn, userId, paymentId, callback) {
  if (!userId) return callback(null, null);
  conn.query(
    `SELECT COUNT(*) AS fails FROM payment_events
     WHERE user_id = ? AND event_type IN (?) AND received_at >= NOW() - INTERVAL ? MINUTE`,
    [userId, FAILURE_EVENTS, WINDOW_MINUTES],
    (err, rows) => {
      if (err) return callback(err);
      const fails = rows[0].fails;
      if (fails < DECLINE_LIMIT) return callback(null, null);
      conn.query(
        "SELECT flag_id FROM fraud_flags WHERE user_id = ? AND rule_code = 'REPEATED_DECLINES' AND status = 'OPEN' LIMIT 1",
        [userId],
        (fErr, open) => {
          if (fErr) return callback(fErr);
          if (open.length) return callback(null, null);
          conn.query('SELECT booking_id FROM payments WHERE payment_id = ?', [paymentId], (bErr, b) => {
            if (bErr) return callback(bErr);
            raiseFlag(conn, {
              userId, paymentId, bookingId: b[0] ? b[0].booking_id : null, rule: 'REPEATED_DECLINES',
              details: `${fails} failed payment attempts within ${WINDOW_MINUTES} minutes. Payments paused until reviewed.`
            }, callback);
          });
        }
      );
    }
  );
}

// Rule 3: large approved payment.
function checkHighValue(conn, p, callback) {
  if (Number(p.amount) < HIGH_VALUE_AMOUNT) return callback(null, null);
  raiseFlag(conn, {
    userId: p.user_id, bookingId: p.booking_id, paymentId: p.payment_id, rule: 'HIGH_VALUE',
    details: `Approved payment of S$${Number(p.amount).toFixed(2)} is at or above the S$${HIGH_VALUE_AMOUNT} review limit.`
  }, callback);
}

// Is this customer's payment paused? OPEN = waiting for staff review, CONFIRMED = staff confirmed fraud.
function isPaymentBlocked(userId, callback) {
  pool.query(
    "SELECT flag_id FROM fraud_flags WHERE user_id = ? AND rule_code = 'REPEATED_DECLINES' AND status IN ('OPEN','CONFIRMED') LIMIT 1",
    [userId],
    (err, rows) => (err ? callback(err) : callback(null, rows.length > 0))
  );
}

// Flags for the admin review page, OPEN ones first.
function listFlags(status, callback) {
  const params = [];
  let where = '';
  if (status) { where = 'WHERE f.status = ?'; params.push(status); }
  pool.query(
    `SELECT f.*, u.name AS customer_name, u.email AS customer_email, b.booking_ref,
            p.amount AS payment_amount, p.status AS payment_status, r.name AS reviewer_name
     FROM fraud_flags f
     JOIN users u ON u.user_id = f.user_id
     LEFT JOIN bookings b ON b.booking_id = f.booking_id
     LEFT JOIN payments p ON p.payment_id = f.payment_id
     LEFT JOIN users r ON r.user_id = f.reviewed_by
     ${where}
     ORDER BY (f.status = 'OPEN') DESC, f.created_at DESC, f.flag_id DESC`,
    params,
    callback
  );
}

// Staff decision on an OPEN flag: CLEARED lifts the payment pause, CONFIRMED keeps it.
function reviewFlag(flagId, adminId, decision, note, callback) {
  pool.query(
    `UPDATE fraud_flags SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW()
     WHERE flag_id = ? AND status = 'OPEN'`,
    [decision, note || null, adminId, flagId],
    (err, res) => (err ? callback(err) : callback(null, res.affectedRows === 1))
  );
}

module.exports = {
  DECLINE_LIMIT, WINDOW_MINUTES, HIGH_VALUE_AMOUNT,
  raiseFlag, checkRepeatedDeclines, checkHighValue, isPaymentBlocked, listFlags, reviewFlag
};
