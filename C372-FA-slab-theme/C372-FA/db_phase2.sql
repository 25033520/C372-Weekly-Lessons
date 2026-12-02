-- ============================================================
-- I declare that this code was written by me.
-- I will not copy or allow others to copy my code.
-- I understand that copying code is considered as plagiarism.
--
-- Student Name: Daniel Cheong
-- Student ID: 25033520
-- Class: C372-004
-- Date created: 02/12/2026
-- ============================================================
-- Phase 2 upgrade: adds refunds and fraud_flags to an EXISTING cardrestore
-- database without deleting test data. (A fresh install just runs db.sql.)
USE cardrestore;

-- Refunds issued by shop staff through Stripe (full or partial).
-- A row is created PENDING before calling Stripe, so two clicks can never
-- refund more than was paid; Stripe's result (or webhook) sets the outcome.
CREATE TABLE IF NOT EXISTS refunds (
  refund_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payment_id INT UNSIGNED NOT NULL,
  stripe_refund_id VARCHAR(100) NULL UNIQUE,  -- Stripe Refund ID (re_...)
  amount DECIMAL(10,2) NOT NULL,
  reason ENUM('requested_by_customer','duplicate','fraudulent') NOT NULL,
  note VARCHAR(255) NULL,                     -- staff note, e.g. "card could not be restored"
  status ENUM('PENDING','SUCCEEDED','FAILED') NOT NULL DEFAULT 'PENDING',
  failure_reason VARCHAR(255) NULL,
  created_by INT UNSIGNED NOT NULL,           -- admin who issued it
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CHECK (amount > 0),
  CONSTRAINT fk_refunds_payment FOREIGN KEY (payment_id) REFERENCES payments(payment_id) ON DELETE CASCADE,
  CONSTRAINT fk_refunds_admin FOREIGN KEY (created_by) REFERENCES users(user_id)
);

-- Fraud and monitoring flags raised automatically by payment rules.
-- REPEATED_DECLINES pauses the customer's payments until staff review it.
CREATE TABLE IF NOT EXISTS fraud_flags (
  flag_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  booking_id INT UNSIGNED NULL,
  payment_id INT UNSIGNED NULL,
  rule_code ENUM('REPEATED_DECLINES','AMOUNT_MISMATCH','HIGH_VALUE') NOT NULL,
  details VARCHAR(255) NOT NULL,
  status ENUM('OPEN','CLEARED','CONFIRMED') NOT NULL DEFAULT 'OPEN',
  review_note VARCHAR(255) NULL,
  reviewed_by INT UNSIGNED NULL,
  reviewed_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_flags_user_status (user_id, status),
  CONSTRAINT fk_flags_user FOREIGN KEY (user_id) REFERENCES users(user_id),
  CONSTRAINT fk_flags_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE SET NULL,
  CONSTRAINT fk_flags_payment FOREIGN KEY (payment_id) REFERENCES payments(payment_id) ON DELETE SET NULL,
  CONSTRAINT fk_flags_admin FOREIGN KEY (reviewed_by) REFERENCES users(user_id)
);

-- Speeds up the "declines in the last hour" check (ignore the error if it already exists)
CREATE INDEX idx_events_user_time ON payment_events (user_id, received_at);
