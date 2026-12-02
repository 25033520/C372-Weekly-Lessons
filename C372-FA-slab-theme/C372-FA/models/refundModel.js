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
// Refunds (full or partial) for approved Stripe payments.
// Flow: reserveRefund (PENDING row, locked) -> Stripe refunds.create -> applyRefundResult.
// The webhook (refund.updated / refund.failed) also calls applyRefundResult, so a refund
// that Stripe finishes later still updates the payment and booking.
const pool = require('../config/db');

const REFUNDABLE = ['APPROVED', 'PARTIALLY_REFUNDED'];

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

const toCents = amount => Math.round(Number(amount) * 100);

// Create a PENDING refund row after checking (with the payment row locked) that the
// amount is not more than what is still refundable. PENDING refunds count as used,
// so two staff clicking at once can never refund more than was paid.
// Returns { error } for a business-rule problem, or { refundId, paymentIntentId, amountCents, bookingRef }.
function reserveRefund(r, callback) {
  inTransaction((conn, done) => {
    conn.query(
      `SELECT p.payment_id, p.amount, p.status, p.payment_intent_id, b.booking_ref
       FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
       WHERE p.payment_id = ? FOR UPDATE`,
      [r.paymentId],
      (err, rows) => {
        if (err) return done(err);
        if (!rows.length) return done(null, { error: 'Payment not found.' });
        const p = rows[0];
        if (!REFUNDABLE.includes(p.status)) return done(null, { error: `A ${p.status} payment cannot be refunded.`, bookingRef: p.booking_ref });
        if (!p.payment_intent_id) return done(null, { error: 'This payment has no Stripe PaymentIntent to refund.', bookingRef: p.booking_ref });
        conn.query(
          "SELECT COALESCE(SUM(amount), 0) AS used FROM refunds WHERE payment_id = ? AND status IN ('PENDING','SUCCEEDED')",
          [p.payment_id],
          (sErr, sum) => {
            if (sErr) return done(sErr);
            const remainingCents = toCents(p.amount) - toCents(sum[0].used);
            if (r.amountCents > remainingCents) {
              return done(null, {
                error: `Refund is more than the refundable balance of S$${(remainingCents / 100).toFixed(2)}.`,
                bookingRef: p.booking_ref
              });
            }
            conn.query(
              'INSERT INTO refunds (payment_id, amount, reason, note, created_by) VALUES (?, ?, ?, ?, ?)',
              [p.payment_id, (r.amountCents / 100).toFixed(2), r.reason, r.note || null, r.adminId],
              (iErr, ins) => (iErr ? done(iErr) : done(null, {
                refundId: ins.insertId, paymentIntentId: p.payment_intent_id,
                amountCents: r.amountCents, bookingRef: p.booking_ref
              }))
            );
          }
        );
      }
    );
  }, callback);
}

// Save Stripe's refund result. When a refund SUCCEEDS the payment becomes PARTIALLY_REFUNDED
// or REFUNDED; a full refund also marks the booking and its cards REFUNDED.
// Safe to call more than once (admin action + webhook): a finished refund is not changed again.
// r: { refundId?, stripeRefundId?, status: 'PENDING'|'SUCCEEDED'|'FAILED', failureReason?, eventId?, eventType? }
function applyRefundResult(r, callback) {
  inTransaction((conn, done) => {
    const logEvent = next => {
      if (!r.eventId) return next();
      conn.query('INSERT INTO payment_events (event_id, event_type, outcome) VALUES (?, ?, ?)',
        [r.eventId, r.eventType, 'received'],
        err => {
          if (err && err.code === 'ER_DUP_ENTRY') return done(null, { duplicate: true });
          if (err) return done(err);
          next();
        });
    };
    const setOutcome = (paymentId, userId, outcome, result) => {
      if (!r.eventId) return done(null, result);
      conn.query('UPDATE payment_events SET payment_id = ?, user_id = ?, outcome = ? WHERE event_id = ?',
        [paymentId, userId, outcome, r.eventId], err => (err ? done(err) : done(null, result)));
    };

    logEvent(() => {
      const byId = r.refundId ? 'rf.refund_id = ?' : 'rf.stripe_refund_id = ?';
      conn.query(
        `SELECT rf.refund_id, rf.status, rf.stripe_refund_id, p.payment_id, p.amount AS paid, p.booking_id, b.user_id
         FROM refunds rf JOIN payments p ON p.payment_id = rf.payment_id JOIN bookings b ON b.booking_id = p.booking_id
         WHERE ${byId} FOR UPDATE`,
        [r.refundId || r.stripeRefundId],
        (err, rows) => {
          if (err) return done(err);
          if (!rows.length) return setOutcome(null, null, 'No matching refund; nothing updated', { updated: false });
          const rf = rows[0];
          if (rf.status !== 'PENDING') {
            return setOutcome(rf.payment_id, rf.user_id, `Ignored: refund already ${rf.status}`, { updated: false, status: rf.status });
          }
          conn.query(
            'UPDATE refunds SET status = ?, stripe_refund_id = COALESCE(stripe_refund_id, ?), failure_reason = ? WHERE refund_id = ?',
            [r.status, r.stripeRefundId || null, r.status === 'FAILED' ? String(r.failureReason || 'Refund failed.').slice(0, 255) : null, rf.refund_id],
            uErr => {
              if (uErr) return done(uErr);
              if (r.status !== 'SUCCEEDED') {
                return setOutcome(rf.payment_id, rf.user_id, `Refund ${r.status}`, { updated: true, status: r.status, refundId: rf.refund_id });
              }
              conn.query(
                "SELECT COALESCE(SUM(amount), 0) AS refunded FROM refunds WHERE payment_id = ? AND status = 'SUCCEEDED'",
                [rf.payment_id],
                (sErr, sum) => {
                  if (sErr) return done(sErr);
                  const full = toCents(sum[0].refunded) >= toCents(rf.paid);
                  const payStatus = full ? 'REFUNDED' : 'PARTIALLY_REFUNDED';
                  conn.query('UPDATE payments SET status = ? WHERE payment_id = ?', [payStatus, rf.payment_id], pErr => {
                    if (pErr) return done(pErr);
                    const result = { updated: true, status: 'SUCCEEDED', paymentStatus: payStatus, refundId: rf.refund_id };
                    if (!full) return setOutcome(rf.payment_id, rf.user_id, `Refund SUCCEEDED; payment ${payStatus}`, result);
                    conn.query("UPDATE bookings SET status = 'REFUNDED' WHERE booking_id = ?", [rf.booking_id], bErr => {
                      if (bErr) return done(bErr);
                      conn.query("UPDATE booking_items SET item_status = 'REFUNDED' WHERE booking_id = ?", [rf.booking_id], iErr =>
                        iErr ? done(iErr)
                             : setOutcome(rf.payment_id, rf.user_id, 'Refund SUCCEEDED; payment and booking REFUNDED', result));
                    });
                  });
                }
              );
            }
          );
        }
      );
    });
  }, callback);
}

// Refunds for one booking (shown on the booking page to the customer and staff).
function getRefundsByBooking(bookingId, callback) {
  pool.query(
    `SELECT rf.refund_id, rf.payment_id, rf.stripe_refund_id, rf.amount, rf.reason, rf.note, rf.status,
            rf.failure_reason, rf.created_at, u.name AS admin_name
     FROM refunds rf JOIN payments p ON p.payment_id = rf.payment_id JOIN users u ON u.user_id = rf.created_by
     WHERE p.booking_id = ? ORDER BY rf.refund_id`,
    [bookingId],
    callback
  );
}

module.exports = { REFUNDABLE, reserveRefund, applyRefundResult, getRefundsByBooking };
