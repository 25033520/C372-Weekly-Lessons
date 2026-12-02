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
const serviceModel = require('../models/serviceModel');
const bookingModel = require('../models/bookingModel');
const refundModel = require('../models/refundModel');

const MAX_CARDS = 10;

// Form fields arrive as a string (one card) or an array (many cards)
const toArray = v => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const isPositiveInt = v => /^[1-9]\d*$/.test(String(v));

// Turn the submitted form into a clean list of cards, or return errors.
// Note: no price is read from the form; prices only come from the database.
function readCards(body = {}) {
  const names = toArray(body.card_name);
  const langs = toArray(body.card_language);
  const services = toArray(body.service_id);
  const cards = [];
  const errors = [];

  for (let i = 0; i < names.length; i++) {
    const name = String(names[i] || '').trim();
    const lang = String(langs[i] || '');
    const serviceId = String(services[i] || '');
    if (!name && !serviceId) continue;                 // skip fully empty rows
    if (name.length < 1 || name.length > 150) errors.push(`Card ${i + 1}: enter the card name (up to 150 characters).`);
    if (!['EN', 'JP'].includes(lang)) errors.push(`Card ${i + 1}: choose English or Japanese.`);
    if (!isPositiveInt(serviceId)) errors.push(`Card ${i + 1}: choose a service.`);
    cards.push({ card_name: name, card_language: lang, service_id: Number(serviceId) });
  }
  if (!cards.length) errors.push('Add at least one card.');
  if (cards.length > MAX_CARDS) errors.push(`You can book up to ${MAX_CARDS} cards at a time.`);
  return { cards, errors };
}

function newBookingForm(req, res) {
  serviceModel.getActiveServices((err, services) => {
    if (err) {
      console.error('Error loading services:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load services.' });
    }
    const cards = req.session.bookingDraft || [{ card_name: '', card_language: 'EN', service_id: Number(req.query.serviceId) || '' }];
    res.render('bookingNew', { title: 'New booking', services, cards, maxCards: MAX_CARDS });
  });
}

function submitDraft(req, res) {
  const { cards, errors } = readCards(req.body || {});
  if (errors.length) {
    req.session.bookingDraft = cards.length ? cards : null;
    errors.forEach(e => req.flash('error', e));
    return res.redirect('/bookings/new');
  }
  req.session.bookingDraft = cards;
  res.redirect('/bookings/summary');
}

function showSummary(req, res) {
  const cards = req.session.bookingDraft;
  if (!cards || !cards.length) return res.redirect('/bookings/new');

  bookingModel.previewBooking(cards, (err, preview) => {
    if (err) {
      console.error('Error pricing booking:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to prepare your booking summary.' });
    }
    if (!preview) {
      req.flash('error', 'One of the selected services is no longer available. Please choose again.');
      return res.redirect('/bookings/new');
    }
    res.render('bookingSummary', { title: 'Booking summary', items: preview.items, total: preview.total });
  });
}

function confirmBooking(req, res) {
  const cards = req.session.bookingDraft;
  if (!cards || !cards.length) return res.redirect('/bookings/new');

  if ((req.body || {}).risk_ack !== 'yes') {
    req.flash('error', 'Please read and accept the restoration notice before confirming.');
    return res.redirect('/bookings/summary');
  }

  bookingModel.createBooking(req.session.user.id, cards, (err, result) => {
    if (err) {
      console.error('Error creating booking:', err);
      req.flash('error', 'Unable to create the booking. Please try again.');
      return res.redirect('/bookings/summary');
    }
    if (!result) {
      req.flash('error', 'One of the selected services is no longer available. Please choose again.');
      return res.redirect('/bookings/new');
    }
    req.session.bookingDraft = null;
    req.flash('success', 'Booking created. Please pay to confirm it - your cards are booked in once payment is received.');
    res.redirect(`/bookings/${result.bookingRef}`);
  });
}

function listMyBookings(req, res) {
  bookingModel.getBookingsByUser(req.session.user.id, (err, bookings) => {
    if (err) {
      console.error('Error loading bookings:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load your bookings.' });
    }
    res.render('bookings', { title: 'My bookings', bookings });
  });
}

function showBooking(req, res) {
  const ref = String(req.params.ref || '');
  if (!/^BK-\d{6}$/.test(ref)) {
    return res.status(404).render('error', { title: 'Not found', message: 'Booking not found.' });
  }
  // Admins can view any booking; customers only their own
  const ownerFilter = req.session.user.role === 'admin' ? null : req.session.user.id;

  bookingModel.getBookingDetail(ref, ownerFilter, (err, booking) => {
    if (err) {
      console.error('Error loading booking:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load this booking.' });
    }
    if (!booking) return res.status(404).render('error', { title: 'Not found', message: 'Booking not found.' });
    refundModel.getRefundsByBooking(booking.booking_id, (rErr, refunds) => {
      if (rErr) {
        console.error('Error loading refunds:', rErr);
        return res.status(500).render('error', { title: 'Error', message: 'Unable to load this booking.' });
      }
      res.render('bookingDetail', {
        title: `Booking ${booking.booking_ref}`, booking, refunds,
        refundable: refundModel.REFUNDABLE, refundReasons: ['requested_by_customer', 'duplicate', 'fraudulent']
      });
    });
  });
}

module.exports = { newBookingForm, submitDraft, showSummary, confirmBooking, listMyBookings, showBooking };
