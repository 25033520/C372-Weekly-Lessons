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
const stripeConfig = require('../config/stripe');
const paymentModel = require('../models/paymentModel');
const fraudModel = require('../models/fraudModel');
const refundModel = require('../models/refundModel');

const toCents = amount => Math.round(Number(amount) * 100);
const BOOKING_REF_RE = /^BK-\d{6}$/;
const SESSION_RE = /^cs_(test|live)_[A-Za-z0-9]+$/;

// Promise wrappers so the Stripe calls (which return Promises) and the
// callback-style models can be used together with async/await.
const promisify = fn => (...args) => new Promise((resolve, reject) =>
  fn(...args, (err, result) => (err ? reject(err) : resolve(result))));
const getBookingForCheckout = promisify(paymentModel.getBookingForCheckout);
const prepareAttempt = promisify(paymentModel.prepareAttempt);
const attachSession = promisify(paymentModel.attachSession);
const closeAttempt = promisify(paymentModel.closeAttempt);
const getPaymentBySession = promisify(paymentModel.getPaymentBySession);

function baseUrl(req) {
  return (process.env.APP_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

// POST /bookings/:ref/pay  - start (or resume) Stripe Checkout for a booking
exports.startCheckout = async (req, res) => {
  const ref = String(req.params.ref || '');
  if (!BOOKING_REF_RE.test(ref)) {
    return res.status(404).render('error', { title: 'Not found', message: 'Booking not found.' });
  }
  const userId = req.session.user.id;

  try {
    const booking = await getBookingForCheckout(ref, userId);
    if (!booking) return res.status(404).render('error', { title: 'Not found', message: 'Booking not found.' });
    if (booking.status !== 'AWAITING_PAYMENT') {
      req.flash('error', 'This booking is not awaiting payment.');
      return res.redirect(`/bookings/${ref}`);
    }

    // The amount comes only from the saved booking and its price snapshots.
    const totalCents = toCents(booking.total_amount);
    const itemsCents = booking.items.reduce((sum, i) => sum + toCents(i.unit_price), 0);
    if (!Number.isSafeInteger(totalCents) || totalCents < 1 || itemsCents !== totalCents) {
      console.error(`Booking ${ref}: total ${totalCents} does not match items ${itemsCents}`);
      return res.status(500).render('error', { title: 'Error', message: 'This booking has an invalid amount. Please contact the shop.' });
    }

    const stripe = stripeConfig.getStripe();

    // Resume an attempt that already has an open Checkout Session.
    const latest = booking.latestPayment;
    if (latest && latest.status === 'PENDING' && latest.provider_ref) {
      const existing = await stripe.checkout.sessions.retrieve(latest.provider_ref);
      if (existing.status === 'open' && existing.url) return res.redirect(303, existing.url);
      if (existing.status === 'complete') {
        return res.redirect(`/payments/success?session_id=${encodeURIComponent(existing.id)}`);
      }
      await closeAttempt(latest.payment_id, userId); // expired: close it and start a new attempt
    }

    // Fraud rule: after repeated declines the customer's payments are paused until staff review
    if (await promisify(fraudModel.isPaymentBlocked)(userId)) {
      req.flash('error', 'Payments on your account are paused after several failed attempts. Our staff will review this shortly. Please contact the shop if you need help.');
      return res.redirect(`/bookings/${ref}`);
    }

    const attempt = await prepareAttempt(booking.booking_id, userId);
    if (!attempt) {
      req.flash('error', 'A payment for this booking is already in progress or finished.');
      return res.redirect(`/bookings/${ref}`);
    }

    const metadata = { bookingRef: ref, paymentId: String(attempt.paymentId), userId: String(userId) };
    const base = baseUrl(req);
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      // No payment_method_types: Stripe shows the methods enabled in the Dashboard (card and PayNow)
      line_items: booking.items.map(i => ({
        price_data: {
          currency: 'sgd',
          product_data: {
            name: `${i.card_name} – ${i.service_name}`,
            description: `Job ${i.job_no} · ${i.card_language === 'JP' ? 'Japanese' : 'English'} card`
          },
          unit_amount: toCents(i.unit_price)
        },
        quantity: 1
      })),
      client_reference_id: ref,
      customer_email: booking.email,
      metadata,
      payment_intent_data: { metadata },
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60, // close unused sessions after 30 min
      success_url: `${base}/payments/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${base}/payments/cancel?booking_ref=${encodeURIComponent(ref)}`
    });

    const saved = await attachSession(attempt.paymentId, session.id);
    if (!saved) {
      await stripe.checkout.sessions.expire(session.id).catch(() => {});
      req.flash('error', 'This payment attempt was already started. Please try again.');
      return res.redirect(`/bookings/${ref}`);
    }
    return res.redirect(303, session.url);
  } catch (err) {
    console.error('Error starting Stripe Checkout:', err.message);
    return res.status(500).render('error', { title: 'Payment error', message: 'Unable to start payment. Please try again later.' });
  }
};

// GET /payments/success?session_id=cs_...  - customer returns from Stripe.
// This page only SHOWS the saved status; the webhook is what updates it.
exports.checkoutReturn = async (req, res) => {
  const sessionId = String(req.query.session_id || '');
  if (!SESSION_RE.test(sessionId)) {
    return res.status(400).render('error', { title: 'Invalid link', message: 'Invalid payment session.' });
  }
  try {
    const payment = await getPaymentBySession(sessionId, req.session.user.id);
    if (!payment) return res.status(404).render('error', { title: 'Not found', message: 'Payment not found.' });
    res.render('paymentResult', { title: 'Payment result', payment, autoRefresh: payment.status === 'PENDING' });
  } catch (err) {
    console.error('Error loading payment result:', err.message);
    res.status(500).render('error', { title: 'Error', message: 'Unable to load the payment result.' });
  }
};

// GET /payments/cancel?booking_ref=BK-...  - customer clicked back on Stripe's page.
// Expire the open session so it cannot be paid later, and close the attempt.
exports.checkoutCancelled = async (req, res) => {
  const ref = String(req.query.booking_ref || '');
  if (!BOOKING_REF_RE.test(ref)) return res.redirect('/bookings');
  const userId = req.session.user.id;
  try {
    const booking = await getBookingForCheckout(ref, userId);
    if (!booking) return res.redirect('/bookings');
    const latest = booking.latestPayment;
    if (latest && latest.status === 'PENDING' && latest.provider_ref) {
      const stripe = stripeConfig.getStripe();
      const session = await stripe.checkout.sessions.retrieve(latest.provider_ref);
      if (session.status === 'open') {
        await stripe.checkout.sessions.expire(session.id);
        const closed = await closeAttempt(latest.payment_id, userId);
        req.flash(closed && closed.status === 'DECLINED' ? 'error' : 'success',
          closed && closed.status === 'DECLINED'
            ? 'Payment declined. Your booking is still awaiting payment; you can try again with another card or PayNow.'
            : 'Checkout was cancelled. Your booking is still awaiting payment.');
      }
    }
    res.redirect(`/bookings/${ref}`);
  } catch (err) {
    console.error('Error cancelling Checkout:', err.message);
    req.flash('error', 'Checkout was cancelled.');
    res.redirect(`/bookings/${ref}`);
  }
};

// GET /payments  - customer's transaction history
exports.listMyPayments = (req, res) => {
  paymentModel.getPaymentsByUser(req.session.user.id, (err, payments) => {
    if (err) {
      console.error('Error loading payments:', err.message);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load your payments.' });
    }
    res.render('payments', { title: 'My payments', payments });
  });
};

// Find out how the customer paid (card or PayNow) from the PaymentIntent.
async function getMethod(stripe, paymentIntentId) {
  if (!paymentIntentId) return null;
  try {
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['payment_method'] });
    const type = pi.payment_method && pi.payment_method.type;
    return type === 'card' ? 'CARD' : type === 'paynow' ? 'PAYNOW' : null;
  } catch (err) {
    console.error('Could not read payment method:', err.message);
    return null;
  }
}

const idOf = v => (v && typeof v === 'object' ? v.id : v) || null;

// POST /payments/webhook  - Stripe tells us the payment outcome
exports.handleWebhook = async (req, res) => {
  let event;
  try {
    event = stripeConfig.getStripe().webhooks.constructEvent(
      req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.sendStatus(400); // not from Stripe (or wrong secret): change nothing
  }

  const stripe = stripeConfig.getStripe();
  const obj = event.data.object;
  const save = promisify(paymentModel.recordOutcome);

  try {
    let result;
    switch (event.type) {
      case 'checkout.session.completed': {
        // Card payments are "paid" straight away; PayNow may still be "unpaid" (waiting for the scan)
        const pi = idOf(obj.payment_intent);
        result = await save({
          eventId: event.id, eventType: event.type, sessionId: obj.id,
          status: obj.payment_status === 'paid' ? 'APPROVED' : 'PENDING',
          method: await getMethod(stripe, pi), paymentIntentId: pi, amountCents: obj.amount_total, failureReason: null
        });
        break;
      }
      case 'checkout.session.async_payment_succeeded': {
        const pi = idOf(obj.payment_intent);
        result = await save({
          eventId: event.id, eventType: event.type, sessionId: obj.id, status: 'APPROVED',
          method: await getMethod(stripe, pi), paymentIntentId: pi, amountCents: obj.amount_total, failureReason: null
        });
        break;
      }
      case 'checkout.session.async_payment_failed': {
        const pi = idOf(obj.payment_intent);
        result = await save({
          eventId: event.id, eventType: event.type, sessionId: obj.id, status: 'DECLINED',
          method: await getMethod(stripe, pi), paymentIntentId: pi, amountCents: obj.amount_total,
          failureReason: 'The payment could not be completed.'
        });
        break;
      }
      case 'checkout.session.expired': {
        // Becomes DECLINED if a card was declined during this session, otherwise CANCELLED
        result = await save({
          eventId: event.id, eventType: event.type, sessionId: obj.id, status: 'EXPIRED',
          method: null, paymentIntentId: idOf(obj.payment_intent), amountCents: obj.amount_total, failureReason: null
        });
        break;
      }
      case 'payment_intent.payment_failed': {
        const meta = obj.metadata || {};
        const err = obj.last_payment_error || {};
        const type = err.payment_method && err.payment_method.type;
        result = await promisify(paymentModel.recordAttemptFailure)({
          eventId: event.id, eventType: event.type, paymentId: Number(meta.paymentId) || 0,
          failureReason: (type === 'paynow' ? 'PayNow QR expired before payment was made.' : (err.message || 'Payment declined.')).slice(0, 255),
          method: type === 'card' ? 'CARD' : type === 'paynow' ? 'PAYNOW' : null,
          paymentIntentId: obj.id
        });
        break;
      }
      case 'refund.created':
      case 'refund.updated':
      case 'refund.failed': {
        // Refund started by staff in this app (Stripe refunds made elsewhere have no refundId and are ignored)
        const refundId = Number((obj.metadata || {}).refundId);
        if (!refundId) return res.json({ received: true, ignored: true });
        const status = obj.status === 'succeeded' ? 'SUCCEEDED'
          : (obj.status === 'failed' || obj.status === 'canceled') ? 'FAILED' : 'PENDING';
        result = await promisify(refundModel.applyRefundResult)({
          eventId: event.id, eventType: event.type, refundId, stripeRefundId: obj.id, status, failureReason: obj.failure_reason
        });
        break;
      }
      default:
        return res.json({ received: true, ignored: true });
    }
    return res.json({ received: true, ...result });
  } catch (err) {
    console.error('Error saving webhook result:', err.message);
    return res.sendStatus(500); // Stripe will retry later
  }
};
