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
// Access control guards
function isLoggedIn(req, res, next) {
  if (req.session.user) return next();
  req.flash('error', 'Please log in first.');
  res.redirect('/login');
}

function isAdmin(req, res, next) {
  if (req.session.user && req.session.user.role === 'admin') return next();
  res.status(403).render('error', { title: 'Access denied', message: 'Only shop staff can view this page.' });
}

function isCustomer(req, res, next) {
  if (req.session.user && req.session.user.role === 'customer') return next();
  res.status(403).render('error', { title: 'Access denied', message: 'Only customers can make payments.' });
}

module.exports = { isLoggedIn, isAdmin, isCustomer };
