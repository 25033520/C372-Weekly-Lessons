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
// Stripe client (test mode). The secret key is read from .env and never
// leaves the server. The client is created on first use and then reused.
const Stripe = require('stripe');

let client = null;

function getStripe() {
  if (client) return client;
  if (!process.env.STRIPE_SECRET_KEY) {
    throw new Error('STRIPE_SECRET_KEY is not configured.');
  }
  if (!process.env.STRIPE_SECRET_KEY.startsWith('sk_test_')) {
    // Safety check for this assignment: never run with live keys
    throw new Error('Only Stripe test keys (sk_test_...) are allowed.');
  }
  client = new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

module.exports = { getStripe };
