-- ============================================================
-- I declare that this code was written by me.
-- I will not copy or allow others to copy my code.
-- I understand that copying code is considered as plagiarism.
--
-- Student Name: Daniel Cheong
-- Student ID: 25033520
-- Class: C372-004
-- Date created: 26/11/2026
-- ============================================================
-- Card Restoration Booking & Payment Platform (C372 FA)
-- Milestone 1 scope: users, services, bookings, booking items,
-- job number counters and (unprocessed) payment records.
-- Refunds, extra charges, buybacks, photos, status history and
-- fraud flags from the ERD are added in later milestones.
-- ============================================================

SET NAMES utf8mb4;
DROP DATABASE IF EXISTS cardrestore;
CREATE DATABASE cardrestore CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE cardrestore;

-- Customers and shop staff (admin)
CREATE TABLE users (
  user_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  email VARCHAR(100) NOT NULL UNIQUE,
  phone VARCHAR(20) NOT NULL,
  telegram_handle VARCHAR(50) NULL,
  password_hash VARCHAR(255) NOT NULL,      -- scrypt "salt:hash", never plain text
  role ENUM('customer','admin') NOT NULL DEFAULT 'customer',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Restoration services (the trusted price source)
CREATE TABLE services (
  service_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  description TEXT NOT NULL,
  price_en DECIMAL(10,2) NOT NULL,
  price_jp DECIMAL(10,2) NOT NULL,
  turnaround VARCHAR(30) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  CHECK (price_en >= 0 AND price_jp >= 0)
);

-- One booking per drop-off; holds the server-calculated total
CREATE TABLE bookings (
  booking_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_ref VARCHAR(20) NULL UNIQUE,      -- set right after insert, e.g. BK-000001
  user_id INT UNSIGNED NOT NULL,
  total_amount DECIMAL(10,2) NOT NULL,
  status ENUM('AWAITING_PAYMENT','PAID','IN_PROGRESS','AWAITING_EXTRA_PAYMENT',
              'COMPLETED','CANCELLED','REFUNDED') NOT NULL DEFAULT 'AWAITING_PAYMENT',
  risk_ack_at DATETIME NOT NULL,            -- when the customer accepted the PSA "altered" risk notice
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bookings_user FOREIGN KEY (user_id) REFERENCES users(user_id)
);

-- One row per card in a booking (one service per card: the highest tier needed)
CREATE TABLE booking_items (
  item_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  job_no VARCHAR(16) NOT NULL UNIQUE,       -- e.g. 2026-NOV-001, restarts each month
  booking_id INT UNSIGNED NOT NULL,
  service_id INT UNSIGNED NOT NULL,
  card_name VARCHAR(150) NOT NULL,
  card_language ENUM('EN','JP') NOT NULL,
  unit_price DECIMAL(10,2) NOT NULL,        -- price snapshot at booking time
  item_status ENUM('PENDING','IN_PROGRESS','REDO','READY_FOR_COLLECTION',
                   'COLLECTED','REFUNDED','BOUGHT_BACK') NOT NULL DEFAULT 'PENDING',
  CONSTRAINT fk_items_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE,
  CONSTRAINT fk_items_service FOREIGN KEY (service_id) REFERENCES services(service_id)
);

-- Monthly job-number counter (locked with FOR UPDATE so numbers never repeat)
CREATE TABLE job_counters (
  period CHAR(7) PRIMARY KEY,               -- e.g. 2026-11
  last_no INT UNSIGNED NOT NULL DEFAULT 0
);

-- Payment records. At Milestone 1 a booking only gets a PENDING record;
-- no provider is contacted and no money moves.
CREATE TABLE payments (
  payment_id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  booking_id INT UNSIGNED NOT NULL,
  payment_type ENUM('BOOKING','EXTRA_CHARGE') NOT NULL DEFAULT 'BOOKING',
  method ENUM('CARD','PAYNOW','CASH') NULL,  -- chosen at checkout (later milestone)
  provider_ref VARCHAR(100) NULL,
  amount DECIMAL(10,2) NOT NULL,
  status ENUM('PENDING','APPROVED','DECLINED','REFUNDED','PARTIALLY_REFUNDED')
         NOT NULL DEFAULT 'PENDING',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings(booking_id) ON DELETE CASCADE
);

-- ---------- Sample data (test data only) ----------
-- admin@ppc.test / admin123   (admin)
-- amy@test.com   / user123    (customer)
-- ben@test.com   / user123    (customer)
INSERT INTO users (name, email, phone, telegram_handle, password_hash, role) VALUES
('Shop Admin', 'admin@ppc.test', '61234567', NULL, 'ee7bba0fbd7d59f9f7df650a08b67341:f60ae96eb69f097a08ad24a5d61306df73d45f13157db3cf98baf3926f689fbf012cfcf7d9ca56c9a4c0e07005328cb04204e3982146e5b37b80c9221989133d', 'admin'),
('Amy Tan',    'amy@test.com',   '91234567', '@amytan', '085190660ceddc8c463ce3e1cf5669e5:6cbc4153a3eae89d1d9aaf0f56a149a05e06b580a612217ceb826ea595bf86ac862264992994cf9bf85bfc53980be3c40fe5d1d4c4c396e005527d0fd80bc52a', 'customer'),
('Ben Lim',    'ben@test.com',   '98765432', NULL, '0fa933ce667e67b67abb1c9d0960618a:2e08d0fed1253ea954b1531e26ed90c01bbef1f451d159de68e3682cb27d7ac3331a0387a095b7985e90802371a0f623e3f322df9520334edce59f1ed4d50f40', 'customer');

INSERT INTO services (name, description, price_en, price_jp, turnaround) VALUES
('Dirt Removal, Scratch Recovery & Clean/Polish',
 'Removes surface dirt and light scratches, then cleans and polishes the card.', 35.00, 35.00, '2-3 weeks'),
('Lifts',
 'Flattens lifted layers and corners. Includes dirt removal, scratch recovery and clean/polish.', 45.00, 45.00, '3-4 weeks'),
('Dents & Creases',
 'Repairs dents and creases. Includes all lower-tier services.', 80.00, 80.00, '~2 months'),
('Whites',
 'Restores whitening on edges and corners. Includes all lower-tier services. Price depends on card language.', 100.00, 120.00, '1-1.5 months');
