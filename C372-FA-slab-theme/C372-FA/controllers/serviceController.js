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

function listServices(req, res) {
  serviceModel.getActiveServices((err, services) => {
    if (err) {
      console.error('Error loading services:', err);
      return res.status(500).render('error', { title: 'Error', message: 'Unable to load services.' });
    }
    res.render('services', { title: 'Services & prices', services });
  });
}

module.exports = { listServices };
