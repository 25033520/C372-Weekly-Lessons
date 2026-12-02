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
const bookingModel = require('../models/bookingModel');
const adminModel = require('../models/adminModel');
const refundModel = require('../models/refundModel');
const fraudModel = require('../models/fraudModel');
const stripeConfig = require('../config/stripe');

const promisify = fn => (...args) => new Promise((resolve, reject) =>
  fn(...args, (err, result) => (err ? reject(err) : resolve(result))));

const PAYMENT_STATUSES = ['PENDING', 'APPROVED', 'DECLINED', 'CANCELLED', 'PARTIALLY_REFUNDED', 'REFUNDED'];
const METHODS = ['CARD', 'PAYNOW'];
const REFUND_REASONS = ['requested_by_customer', 'duplicate', 'fraudulent'];
const FLAG_STATUSES = ['OPEN', 'CLEARED', 'CONFIRMED'];

function serverError(res, what, err) {
  console.error(`Error ${what}:`, err.message || err);
  res.status(500).render('error', { title: 'Error', message: `Unable to ${what}.` });
}

// GET /admin/bookings
function listAllBookings(req, res) {
  bookingModel.getAllBookings((err, bookings) => {
    if (err) return serverError(res, 'load bookings', err);
    res.render('adminBookings', { title: 'All bookings', bookings });
  });
}

// GET /admin/dashboard  - payment monitoring overview
function dashboard(req, res) {
  adminModel.getDashboard((err, data) => {
    if (err) return serverError(res, 'load the dashboard', err);
    const t = data.totals;
    const decided = Number(t.paid_count) + Number(t.declined_count);
    // Fill in all 7 days so days with no sales show as S$0
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(); d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const row = data.daily.find(r => r.day === key);
      days.push({ day: key, total: row ? Number(row.total) : 0, count: row ? Number(row.count) : 0 });
    }
    res.render('adminDashboard', {
      title: 'Payment dashboard',
      d: data,
      days,
      net: Number(t.gross) - Number(data.refunds.refunded),
      successRate: decided ? Math.round((Number(t.paid_count) / decided) * 100) : null,
      rules: { limit: fraudModel.DECLINE_LIMIT, window: fraudModel.WINDOW_MINUTES, high: fraudModel.HIGH_VALUE_AMOUNT }
    });
  });
}

// GET /admin/payments?status=&method=  - every payment attempt, filterable
function listAllPayments(req, res) {
  const filters = {
    status: PAYMENT_STATUSES.includes(req.query.status) ? req.query.status : '',
    method: METHODS.includes(req.query.method) ? req.query.method : ''
  };
  adminModel.getAllPayments(filters, (err, payments) => {
    if (err) return serverError(res, 'load payments', err);
    res.render('adminPayments', { title: 'All payments', payments, filters, statuses: PAYMENT_STATUSES, methods: METHODS });
  });
}

// POST /admin/payments/:id/refund  - full or partial refund through Stripe
async function refundPayment(req, res) {
  const paymentId = Number(req.params.id);
  const back = ref => res.redirect(ref ? `/bookings/${ref}` : '/admin/payments');
  if (!Number.isInteger(paymentId) || paymentId < 1) return back();

  // Validate input: amount in dollars with up to 2 decimals, reason from a fixed list
  const amountText = String(req.body.amount || '').trim();
  const reason = String(req.body.reason || '');
  const note = String(req.body.note || '').trim().slice(0, 255);
  const bookingRef = /^BK-\d{6}$/.test(req.body.booking_ref) ? req.body.booking_ref : null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(amountText) || Number(amountText) <= 0) {
    req.flash('error', 'Enter a refund amount greater than 0, e.g. 35 or 17.50.');
    return back(bookingRef);
  }
  if (!REFUND_REASONS.includes(reason)) {
    req.flash('error', 'Choose a refund reason.');
    return back(bookingRef);
  }
  const amountCents = Math.round(Number(amountText) * 100);

  let reserved;
  try {
    reserved = await promisify(refundModel.reserveRefund)({ paymentId, amountCents, reason, note, adminId: req.session.user.id });
  } catch (err) {
    return serverError(res, 'start the refund', err);
  }
  if (reserved.error) {
    req.flash('error', reserved.error);
    return back(reserved.bookingRef || bookingRef);
  }

  const apply = promisify(refundModel.applyRefundResult);
  try {
    const stripe = stripeConfig.getStripe();
    // Idempotency key = our refund row, so a retried request can never refund twice
    const refund = await stripe.refunds.create({
      payment_intent: reserved.paymentIntentId,
      amount: amountCents,
      reason,
      metadata: { refundId: String(reserved.refundId), paymentId: String(paymentId), bookingRef: reserved.bookingRef }
    }, { idempotencyKey: `refund-${reserved.refundId}` });

    const status = refund.status === 'succeeded' ? 'SUCCEEDED'
      : (refund.status === 'failed' || refund.status === 'canceled') ? 'FAILED' : 'PENDING';
    const result = await apply({ refundId: reserved.refundId, stripeRefundId: refund.id, status, failureReason: refund.failure_reason });

    if (status === 'SUCCEEDED') {
      req.flash('success', `Refund of S$${(amountCents / 100).toFixed(2)} succeeded.${result.paymentStatus ? ` Payment is now ${result.paymentStatus}.` : ''}`);
    } else if (status === 'PENDING') {
      req.flash('success', `Refund of S$${(amountCents / 100).toFixed(2)} sent to Stripe and is processing. It will update automatically.`);
    } else {
      req.flash('error', `Stripe could not complete the refund (${refund.failure_reason || 'failed'}).`);
    }
  } catch (err) {
    // Stripe rejected the request: release the reserved amount by marking the refund FAILED
    console.error('Stripe refund error:', err.message);
    await apply({ refundId: reserved.refundId, status: 'FAILED', failureReason: err.message }).catch(() => {});
    req.flash('error', `Refund failed: ${err.message}`);
  }
  back(reserved.bookingRef);
}

// GET /admin/fraud?status=  - fraud and monitoring flags
function listFlags(req, res) {
  const status = FLAG_STATUSES.includes(req.query.status) ? req.query.status : '';
  fraudModel.listFlags(status, (err, flags) => {
    if (err) return serverError(res, 'load fraud flags', err);
    res.render('adminFraud', {
      title: 'Fraud & monitoring', flags, status, statuses: FLAG_STATUSES,
      rules: { limit: fraudModel.DECLINE_LIMIT, window: fraudModel.WINDOW_MINUTES, high: fraudModel.HIGH_VALUE_AMOUNT }
    });
  });
}

// POST /admin/fraud/:id/review  - staff clears or confirms a flag
function reviewFlag(req, res) {
  const flagId = Number(req.params.id);
  const decision = String(req.body.decision || '');
  const note = String(req.body.note || '').trim().slice(0, 255);
  if (!Number.isInteger(flagId) || !['CLEARED', 'CONFIRMED'].includes(decision)) {
    req.flash('error', 'Invalid review.');
    return res.redirect('/admin/fraud');
  }
  fraudModel.reviewFlag(flagId, req.session.user.id, decision, note, (err, changed) => {
    if (err) return serverError(res, 'save the review', err);
    if (!changed) req.flash('error', 'This flag was already reviewed.');
    else req.flash('success', decision === 'CLEARED'
      ? `Flag #${flagId} cleared. Any payment pause from it is lifted.`
      : `Flag #${flagId} confirmed as fraud. The customer stays blocked from paying.`);
    res.redirect('/admin/fraud');
  });
}

module.exports = { listAllBookings, dashboard, listAllPayments, refundPayment, listFlags, reviewFlag, REFUND_REASONS };
