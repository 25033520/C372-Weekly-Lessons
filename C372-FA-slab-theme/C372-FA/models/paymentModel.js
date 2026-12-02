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
const pool = require('../config/db');
const fraudModel = require('./fraudModel');

// Helper: run fn(conn, done) inside one transaction on a single pooled connection.
// fn must call done(err, result); done commits on success and rolls back on error.
function inTransaction(fn, callback) {
  pool.getConnection((connErr, conn) => {
    if (connErr) return callback(connErr);
    conn.beginTransaction(txErr => {
      if (txErr) { conn.release(); return callback(txErr); }
      fn(conn, (err, result) => {
        if (err) return conn.rollback(() => { conn.release(); callback(err); });
        conn.commit(commitErr => {
          if (commitErr) return conn.rollback(() => { conn.release(); callback(commitErr); });
          conn.release();
          callback(null, result);
        });
      });
    });
  });
}

// Booking (owned by this user) with its cards and its latest payment attempt.
function getBookingForCheckout(bookingRef, userId, callback) {
  pool.query(
    `SELECT b.booking_id, b.booking_ref, b.total_amount, b.status, u.email
     FROM bookings b JOIN users u ON u.user_id = b.user_id
     WHERE b.booking_ref = ? AND b.user_id = ?`,
    [bookingRef, userId],
    (err, rows) => {
      if (err) return callback(err);
      if (!rows.length) return callback(null, null);
      const booking = rows[0];
      pool.query(
        `SELECT i.job_no, i.card_name, i.card_language, i.unit_price, s.name AS service_name
         FROM booking_items i JOIN services s ON s.service_id = i.service_id
         WHERE i.booking_id = ? ORDER BY i.item_id`,
        [booking.booking_id],
        (itemErr, items) => {
          if (itemErr) return callback(itemErr);
          pool.query(
            `SELECT payment_id, provider_ref, status FROM payments
             WHERE booking_id = ? AND payment_type = 'BOOKING'
             ORDER BY payment_id DESC LIMIT 1`,
            [booking.booking_id],
            (payErr, pays) => {
              if (payErr) return callback(payErr);
              callback(null, { ...booking, items, latestPayment: pays[0] || null });
            }
          );
        }
      );
    }
  );
}

// Get a PENDING payment row with no Stripe session yet, ready for a new attempt.
// Re-uses the booking's unused PENDING row, otherwise inserts a new attempt row.
// Returns null if the booking is no longer awaiting payment.
function prepareAttempt(bookingId, userId, callback) {
  inTransaction((conn, done) => {
    conn.query(
      'SELECT booking_id, total_amount, status FROM bookings WHERE booking_id = ? AND user_id = ? FOR UPDATE',
      [bookingId, userId],
      (err, rows) => {
        if (err) return done(err);
        if (!rows.length || rows[0].status !== 'AWAITING_PAYMENT') return done(null, null);
        const booking = rows[0];
        conn.query(
          `SELECT payment_id, provider_ref, status FROM payments
           WHERE booking_id = ? AND payment_type = 'BOOKING' ORDER BY payment_id DESC LIMIT 1 FOR UPDATE`,
          [bookingId],
          (pErr, pays) => {
            if (pErr) return done(pErr);
            const latest = pays[0];
            if (latest && latest.status === 'PENDING' && !latest.provider_ref) {
              return done(null, { paymentId: latest.payment_id });
            }
            if (latest && latest.status === 'PENDING') return done(null, null); // an attempt is still open
            conn.query(
              "INSERT INTO payments (booking_id, payment_type, amount, status) VALUES (?, 'BOOKING', ?, 'PENDING')",
              [bookingId, booking.total_amount],
              (insErr, ins) => (insErr ? done(insErr) : done(null, { paymentId: ins.insertId }))
            );
          }
        );
      }
    );
  }, callback);
}

// Link the Stripe Checkout Session to the payment attempt (only if still unused).
function attachSession(paymentId, sessionId, callback) {
  pool.query(
    "UPDATE payments SET provider_ref = ? WHERE payment_id = ? AND status = 'PENDING' AND provider_ref IS NULL",
    [sessionId, paymentId],
    (err, res) => (err ? callback(err) : callback(null, res.affectedRows === 1))
  );
}

// Customer left Checkout (or the session expired): close the attempt.
// A card decline earlier in the same session makes the attempt DECLINED, otherwise CANCELLED.
function closeAttempt(paymentId, userId, callback) {
  inTransaction((conn, done) => {
    conn.query(
      `SELECT p.payment_id, p.status, p.failure_reason FROM payments p
       JOIN bookings b ON b.booking_id = p.booking_id
       WHERE p.payment_id = ? AND (? IS NULL OR b.user_id = ?) FOR UPDATE`,
      [paymentId, userId, userId],
      (err, rows) => {
        if (err) return done(err);
        if (!rows.length) return done(null, null);
        const p = rows[0];
        if (p.status !== 'PENDING') return done(null, { status: p.status, changed: false });
        const status = p.failure_reason ? 'DECLINED' : 'CANCELLED';
        conn.query('UPDATE payments SET status = ? WHERE payment_id = ?', [status, paymentId],
          upErr => (upErr ? done(upErr) : done(null, { status, changed: true })));
      }
    );
  }, callback);
}

// Record a verified Stripe outcome for a Checkout Session.
// - Each Stripe event is logged once (payment_events); a repeat delivery is ignored.
// - Only a PENDING attempt can change; APPROVED also needs the exact booking amount.
// - APPROVED moves the booking from AWAITING_PAYMENT to PAID in the same transaction.
// outcome: { eventId, eventType, sessionId, status, method, paymentIntentId, amountCents, failureReason }
function recordOutcome(o, callback) {
  inTransaction((conn, done) => {
    conn.query(
      'INSERT INTO payment_events (event_id, event_type, outcome) VALUES (?, ?, ?)',
      [o.eventId, o.eventType, 'received'],
      insErr => {
        if (insErr && insErr.code === 'ER_DUP_ENTRY') return done(null, { duplicate: true });
        if (insErr) return done(insErr);

        // Log what was done with the event; `after` optionally runs a fraud rule in the same transaction.
        const finish = (paymentId, userId, outcome, result, after) =>
          conn.query('UPDATE payment_events SET payment_id = ?, user_id = ?, outcome = ? WHERE event_id = ?',
            [paymentId, userId, outcome, o.eventId],
            logErr => {
              if (logErr) return done(logErr);
              if (!after) return done(null, { ...result, outcome });
              after((fErr, flag) => (fErr ? done(fErr) : done(null, { ...result, outcome, flag: flag || null })));
            });

        conn.query(
          `SELECT p.payment_id, p.status, p.amount, p.failure_reason, b.booking_id, b.status AS booking_status,
                  b.total_amount, b.user_id
           FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
           WHERE p.provider_ref = ? FOR UPDATE`,
          [o.sessionId],
          (selErr, rows) => {
            if (selErr) return done(selErr);
            if (!rows.length) return finish(null, null, 'No matching payment attempt; nothing updated', { updated: false });
            const p = rows[0];

            if (p.status !== 'PENDING') {
              return finish(p.payment_id, p.user_id, `Ignored: attempt already ${p.status}`, { updated: false });
            }
            let newStatus = o.status;
            if (newStatus === 'EXPIRED') newStatus = p.failure_reason ? 'DECLINED' : 'CANCELLED';

            if (newStatus === 'APPROVED') {
              const expected = Math.round(Number(p.amount) * 100);
              if (o.amountCents !== expected) {
                const msg = `Rejected: Stripe amount ${o.amountCents} does not match expected ${expected} cents`;
                return finish(p.payment_id, p.user_id, msg, { updated: false },
                  cb => fraudModel.raiseFlag(conn, {
                    userId: p.user_id, bookingId: p.booking_id, paymentId: p.payment_id, rule: 'AMOUNT_MISMATCH', details: msg
                  }, cb));
              }
            }

            conn.query(
              `UPDATE payments SET status = ?, method = COALESCE(?, method),
                 payment_intent_id = COALESCE(?, payment_intent_id),
                 failure_reason = COALESCE(?, failure_reason),
                 paid_at = IF(? = 'APPROVED', NOW(), paid_at)
               WHERE payment_id = ?`,
              [newStatus, o.method, o.paymentIntentId, o.failureReason, newStatus, p.payment_id],
              upErr => {
                if (upErr) return done(upErr);
                if (newStatus === 'DECLINED') {
                  return finish(p.payment_id, p.user_id, `Payment ${newStatus}`, { updated: true, status: newStatus },
                    cb => fraudModel.checkRepeatedDeclines(conn, p.user_id, p.payment_id, cb));
                }
                if (newStatus !== 'APPROVED' || p.booking_status !== 'AWAITING_PAYMENT') {
                  return finish(p.payment_id, p.user_id, `Payment ${newStatus}`, { updated: true, status: newStatus });
                }
                conn.query("UPDATE bookings SET status = 'PAID' WHERE booking_id = ?", [p.booking_id], bErr =>
                  bErr ? done(bErr)
                       : finish(p.payment_id, p.user_id, 'Payment APPROVED; booking PAID', { updated: true, status: newStatus },
                           cb => fraudModel.checkHighValue(conn, p, cb)));
              }
            );
          }
        );
      }
    );
  }, callback);
}

// A card was declined inside an open Checkout Session. The attempt stays PENDING
// (the customer may try another card), but the reason is saved and the event logged.
function recordAttemptFailure(o, callback) {
  inTransaction((conn, done) => {
    conn.query(
      'INSERT INTO payment_events (event_id, event_type, outcome) VALUES (?, ?, ?)',
      [o.eventId, o.eventType, 'received'],
      insErr => {
        if (insErr && insErr.code === 'ER_DUP_ENTRY') return done(null, { duplicate: true });
        if (insErr) return done(insErr);
        conn.query(
          `SELECT p.payment_id, b.user_id FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
           WHERE p.payment_id = ? AND p.status = 'PENDING' FOR UPDATE`,
          [o.paymentId],
          (selErr, rows) => {
            if (selErr) return done(selErr);
            const row = rows[0];
            const outcome = row ? `Attempt failed: ${o.failureReason}` : 'No pending attempt; nothing updated';
            // Log the event, then run the repeated-declines rule (it counts this event too)
            const next = () => conn.query(
              'UPDATE payment_events SET payment_id = ?, user_id = ?, outcome = ? WHERE event_id = ?',
              [row ? row.payment_id : null, row ? row.user_id : null, outcome, o.eventId],
              logErr => {
                if (logErr) return done(logErr);
                if (!row) return done(null, { updated: false });
                fraudModel.checkRepeatedDeclines(conn, row.user_id, row.payment_id,
                  (fErr, flag) => (fErr ? done(fErr) : done(null, { updated: true, flag: flag || null })));
              });
            if (!row) return next();
            conn.query(
              'UPDATE payments SET failure_reason = ?, method = COALESCE(?, method), payment_intent_id = COALESCE(?, payment_intent_id) WHERE payment_id = ?',
              [o.failureReason, o.method, o.paymentIntentId, row.payment_id],
              upErr => (upErr ? done(upErr) : next())
            );
          }
        );
      }
    );
  }, callback);
}

// One payment attempt, only if it belongs to this user (used by the result page).
function getPaymentBySession(sessionId, userId, callback) {
  pool.query(
    `SELECT p.payment_id, p.method, p.provider_ref, p.amount, p.status, p.failure_reason, p.paid_at, p.created_at,
            b.booking_ref, b.status AS booking_status
     FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
     WHERE p.provider_ref = ? AND b.user_id = ?`,
    [sessionId, userId],
    (err, rows) => (err ? callback(err) : callback(null, rows[0] || null))
  );
}

// Transaction history for one customer (newest first).
function getPaymentsByUser(userId, callback) {
  pool.query(
    `SELECT p.payment_id, p.payment_type, p.method, p.provider_ref, p.amount, p.status, p.failure_reason,
            p.paid_at, p.created_at, b.booking_ref, b.status AS booking_status
     FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
     WHERE b.user_id = ? AND p.provider_ref IS NOT NULL
     ORDER BY p.created_at DESC, p.payment_id DESC`,
    [userId],
    callback
  );
}

module.exports = {
  getBookingForCheckout, prepareAttempt, attachSession, closeAttempt,
  recordOutcome, recordAttemptFailure, getPaymentBySession, getPaymentsByUser
};
