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
const router = require('express').Router();
const { isLoggedIn } = require('../middleware/auth');
const bookingController = require('../controllers/bookingController');

router.get('/bookings/new', isLoggedIn, bookingController.newBookingForm);
router.post('/bookings/summary', isLoggedIn, bookingController.submitDraft);
router.get('/bookings/summary', isLoggedIn, bookingController.showSummary);
router.post('/bookings', isLoggedIn, bookingController.confirmBooking);
router.get('/bookings', isLoggedIn, bookingController.listMyBookings);
router.get('/bookings/:ref', isLoggedIn, bookingController.showBooking);

module.exports = router;
