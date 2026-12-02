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

// Home page shows the live price list from the services table
function home(req, res) {
  serviceModel.getActiveServices((err, services) => {
    if (err) console.error('Error loading services for home page:', err.message);
    res.render('index', { title: 'Card restoration in Singapore', services: err ? [] : services, fullWidth: true });
  });
}
module.exports = { home };
