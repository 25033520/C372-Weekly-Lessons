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
const router = require('express').Router();
const { isLoggedIn, isCustomer } = require('../middleware/auth');
const paymentController = require('../controllers/paymentController');

router.post('/bookings/:ref/pay', isLoggedIn, isCustomer, paymentController.startCheckout);
router.get('/payments/success', isLoggedIn, isCustomer, paymentController.checkoutReturn);
router.get('/payments/cancel', isLoggedIn, isCustomer, paymentController.checkoutCancelled);
router.get('/payments', isLoggedIn, isCustomer, paymentController.listMyPayments);

module.exports = router;
