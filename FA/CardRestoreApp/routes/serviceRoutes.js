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
const serviceController = require('../controllers/serviceController');

// Public: anyone can see services and prices
router.get('/services', serviceController.listServices);

module.exports = router;
