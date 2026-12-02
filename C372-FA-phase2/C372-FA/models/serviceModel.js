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
const pool = require('../config/db');

function getActiveServices(callback) {
  pool.query(
    'SELECT service_id, name, description, price_en, price_jp, turnaround FROM services WHERE is_active = 1 ORDER BY price_en, service_id',
    callback
  );
}

module.exports = { getActiveServices };
