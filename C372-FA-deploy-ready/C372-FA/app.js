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
// Card Restoration Booking & Payment Platform - entry point
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const flash = require('connect-flash');

const app = express();
const PORT = process.env.PORT || 3000;

if (!process.env.SESSION_SECRET) {
  console.error('SESSION_SECRET is missing. Copy .env.example to .env and fill it in.');
  process.exit(1);
}

app.set('view engine', 'ejs');

// On Render the app sits behind an HTTPS proxy: trust it so secure cookies work
const isProduction = process.env.NODE_ENV === 'production';
if (isProduction) app.set('trust proxy', 1);

// Stripe webhook needs the raw body, so it is mounted before the body parsers
app.use(require('./routes/paymentWebhookRoutes'));

app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(express.static('public'));

app.use(session({
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: isProduction, maxAge: 2 * 60 * 60 * 1000 }
}));
app.use(flash());

// Make the signed-in user and flash messages available to every view
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  res.locals.currentPath = req.path;
  res.locals.success = req.flash('success');
  res.locals.error = req.flash('error');
  next();
});

app.use(require('./routes/indexRoutes'));
app.use(require('./routes/authRoutes'));
app.use(require('./routes/serviceRoutes'));
app.use(require('./routes/bookingRoutes'));
app.use(require('./routes/paymentRoutes'));
app.use(require('./routes/adminRoutes'));

// 404 for anything else
app.use((req, res) => {
  res.status(404).render('error', { title: 'Page not found', message: 'The page you are looking for does not exist.' });
});

app.listen(PORT, () => console.log(`App running on http://localhost:${PORT}`));
