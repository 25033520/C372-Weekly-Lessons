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
// MySQL connection pool. Credentials come from .env, never from the code.
const mysql = require('mysql2');

// Cloud databases (e.g. Aiven on Render) need TLS. DB_SSL_CA holds the provider's
// CA certificate so the server's identity is verified (never rejectUnauthorized: false).
let ssl;
if (process.env.DB_SSL_CA) ssl = { ca: process.env.DB_SSL_CA.replace(/\\n/g, '\n'), rejectUnauthorized: true };
else if (process.env.DB_SSL === 'true') ssl = { rejectUnauthorized: true };

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || 'cardrestore',
  ssl,
  waitForConnections: true,
  connectionLimit: 10
});

module.exports = pool;
