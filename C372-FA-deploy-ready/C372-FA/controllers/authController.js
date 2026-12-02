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
const userModel = require('../models/userModel');
const { hashPassword, verifyPassword } = require('../helpers/password');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[689]\d{7}$/;          // Singapore 8-digit number
const TELEGRAM_RE = /^@[A-Za-z0-9_]{5,32}$/;

function showSignup(req, res) {
  res.render('signup', { title: 'Sign up', form: {} });
}

function signup(req, res) {
  req.body = req.body || {};
  const form = {
    name: String(req.body.name || '').trim(),
    email: String(req.body.email || '').trim().toLowerCase(),
    phone: String(req.body.phone || '').replace(/\s+/g, ''),
    telegram: String(req.body.telegram || '').trim(),
  };
  const password = String(req.body.password || '');
  const errors = [];

  if (form.name.length < 2 || form.name.length > 100) errors.push('Enter your name (2–100 characters).');
  if (!EMAIL_RE.test(form.email) || form.email.length > 100) errors.push('Enter a valid email address.');
  if (!PHONE_RE.test(form.phone)) errors.push('Enter an 8-digit Singapore phone number.');
  if (form.telegram && !TELEGRAM_RE.test(form.telegram)) errors.push('Telegram handle must look like @username.');
  if (password.length < 8) errors.push('Password must be at least 8 characters.');
  if (password !== String(req.body.confirm_password || '')) errors.push('Passwords do not match.');

  if (errors.length) return res.status(400).render('signup', { title: 'Sign up', form, errors });

  userModel.createCustomer({ ...form, passwordHash: hashPassword(password) }, err => {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(400).render('signup', { title: 'Sign up', form, errors: ['That email is already registered.'] });
    }
    if (err) {
      console.error('Signup failed:', err);
      return res.status(500).render('signup', { title: 'Sign up', form, errors: ['Sign up failed. Please try again.'] });
    }
    req.flash('success', 'Account created. Please log in.');
    res.redirect('/login');
  });
}

function showLogin(req, res) {
  res.render('login', { title: 'Log in' });
}

function login(req, res) {
  req.body = req.body || {};
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  userModel.findByEmail(email, (err, user) => {
    if (err) {
      console.error('Login failed:', err);
      req.flash('error', 'Login failed. Please try again.');
      return res.redirect('/login');
    }
    // Same message for wrong email or wrong password (do not reveal which)
    if (!user || !verifyPassword(password, user.password_hash)) {
      req.flash('error', 'Invalid email or password.');
      return res.redirect('/login');
    }
    // New session ID after login to prevent session fixation
    req.session.regenerate(regErr => {
      if (regErr) {
        req.flash('error', 'Login failed. Please try again.');
        return res.redirect('/login');
      }
      req.session.user = { id: user.user_id, name: user.name, role: user.role };
      req.flash('success', `Welcome back, ${user.name}.`);
      res.redirect(user.role === 'admin' ? '/admin/dashboard' : '/services');
    });
  });
}

function logout(req, res) {
  req.session.destroy(() => res.redirect('/login'));
}

module.exports = { showSignup, signup, showLogin, login, logout };
