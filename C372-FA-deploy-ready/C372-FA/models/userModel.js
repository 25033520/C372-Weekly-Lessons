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

function findByEmail(email, callback) {
  pool.query('SELECT * FROM users WHERE email = ?', [email], (err, rows) => {
    if (err) return callback(err);
    callback(null, rows[0] || null);
  });
}

function createCustomer(user, callback) {
  const sql = `INSERT INTO users (name, email, phone, telegram_handle, password_hash, role)
               VALUES (?, ?, ?, ?, ?, 'customer')`;
  pool.query(sql, [user.name, user.email, user.phone, user.telegram || null, user.passwordHash], callback);
}

module.exports = { findByEmail, createCustomer };
