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
// Stripe webhook. Mounted in app.js BEFORE express.json()/urlencoded() so the
// raw request body is kept for signature verification. No login is needed:
// the request is authenticated by Stripe's signature instead.
const router = require('express').Router();
const express = require('express');
const paymentController = require('../controllers/paymentController');

router.post('/payments/webhook', express.raw({ type: 'application/json' }), paymentController.handleWebhook);

module.exports = router;
