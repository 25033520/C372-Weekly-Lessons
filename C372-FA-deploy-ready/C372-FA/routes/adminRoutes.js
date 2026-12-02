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
const { isLoggedIn, isAdmin } = require('../middleware/auth');
const adminController = require('../controllers/adminController');

router.get('/admin', isLoggedIn, isAdmin, (req, res) => res.redirect('/admin/dashboard'));
router.get('/admin/dashboard', isLoggedIn, isAdmin, adminController.dashboard);
router.get('/admin/bookings', isLoggedIn, isAdmin, adminController.listAllBookings);
router.get('/admin/payments', isLoggedIn, isAdmin, adminController.listAllPayments);
router.post('/admin/payments/:id/refund', isLoggedIn, isAdmin, adminController.refundPayment);
router.get('/admin/fraud', isLoggedIn, isAdmin, adminController.listFlags);
router.post('/admin/fraud/:id/review', isLoggedIn, isAdmin, adminController.reviewFlag);

module.exports = router;
