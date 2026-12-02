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

function listAllBookings(req, res) {
  bookingModel.getAllBookings((err, bookings) => {
    if (err) {
      console.error('Error loading bookings:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load bookings.' });
    }
    res.render('adminBookings', { title: 'All bookings', bookings });
  });
}

module.exports = { listAllBookings };
