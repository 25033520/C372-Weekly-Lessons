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
// Read-only queries for the staff payment dashboard and the all-payments list.
// Only attempts that reached Stripe (provider_ref set) are counted.
const pool = require('../config/db');

const PAID_STATUSES = "('APPROVED','PARTIALLY_REFUNDED','REFUNDED')";

function getDashboard(callback) {
  const out = {};
  pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN status IN ${PAID_STATUSES} THEN amount END), 0) AS gross,
       SUM(status IN ${PAID_STATUSES}) AS paid_count,
       SUM(status = 'DECLINED') AS declined_count,
       SUM(status = 'CANCELLED') AS cancelled_count,
       SUM(status = 'PENDING') AS pending_count,
       SUM(status = 'PENDING' AND created_at < NOW() - INTERVAL 30 MINUTE) AS stuck_pending,
       COUNT(*) AS attempts
     FROM payments WHERE provider_ref IS NOT NULL`,
    (err, rows) => {
      if (err) return callback(err);
      out.totals = rows[0];
      pool.query("SELECT COALESCE(SUM(amount), 0) AS refunded, COUNT(*) AS refund_count FROM refunds WHERE status = 'SUCCEEDED'", (rErr, rf) => {
        if (rErr) return callback(rErr);
        out.refunds = rf[0];
        pool.query(
          `SELECT status, COUNT(*) AS count, COALESCE(SUM(amount), 0) AS total
           FROM payments WHERE provider_ref IS NOT NULL GROUP BY status ORDER BY count DESC`,
          (sErr, byStatus) => {
            if (sErr) return callback(sErr);
            out.byStatus = byStatus;
            pool.query(
              `SELECT COALESCE(method, 'Not chosen') AS method,
                      SUM(status IN ${PAID_STATUSES}) AS paid, SUM(status = 'DECLINED') AS declined,
                      COALESCE(SUM(CASE WHEN status IN ${PAID_STATUSES} THEN amount END), 0) AS total
               FROM payments WHERE provider_ref IS NOT NULL GROUP BY method ORDER BY total DESC`,
              (mErr, byMethod) => {
                if (mErr) return callback(mErr);
                out.byMethod = byMethod;
                pool.query(
                  `SELECT DATE_FORMAT(DATE(paid_at), '%Y-%m-%d') AS day, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS count
                   FROM payments WHERE status IN ${PAID_STATUSES} AND paid_at >= CURDATE() - INTERVAL 6 DAY
                   GROUP BY DATE(paid_at) ORDER BY day`,
                  (dErr, daily) => {
                    if (dErr) return callback(dErr);
                    out.daily = daily;
                    pool.query(
                      `SELECT f.flag_id, f.rule_code, f.details, f.created_at, u.name AS customer_name, b.booking_ref
                       FROM fraud_flags f JOIN users u ON u.user_id = f.user_id LEFT JOIN bookings b ON b.booking_id = f.booking_id
                       WHERE f.status = 'OPEN' ORDER BY f.created_at DESC LIMIT 5`,
                      (fErr, flags) => {
                        if (fErr) return callback(fErr);
                        out.openFlags = flags;
                        pool.query("SELECT COUNT(*) AS n FROM fraud_flags WHERE status = 'OPEN'", (cErr, c) => {
                          if (cErr) return callback(cErr);
                          out.openFlagCount = c[0].n;
                          callback(null, out);
                        });
                      }
                    );
                  }
                );
              }
            );
          }
        );
      });
    }
  );
}

// Every payment attempt that reached Stripe, with optional filters.
function getAllPayments(filters, callback) {
  const where = ['p.provider_ref IS NOT NULL'];
  const params = [];
  if (filters.status) { where.push('p.status = ?'); params.push(filters.status); }
  if (filters.method) { where.push('p.method = ?'); params.push(filters.method); }
  pool.query(
    `SELECT p.payment_id, p.method, p.provider_ref, p.amount, p.status, p.failure_reason, p.paid_at, p.created_at,
            b.booking_ref, u.name AS customer_name,
            (SELECT COALESCE(SUM(rf.amount), 0) FROM refunds rf WHERE rf.payment_id = p.payment_id AND rf.status = 'SUCCEEDED') AS refunded
     FROM payments p JOIN bookings b ON b.booking_id = p.booking_id JOIN users u ON u.user_id = b.user_id
     WHERE ${where.join(' AND ')}
     ORDER BY p.created_at DESC, p.payment_id DESC`,
    params,
    callback
  );
}

module.exports = { getDashboard, getAllPayments };
