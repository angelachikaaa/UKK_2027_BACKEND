-- =====================================================================
-- MIGRASI FITUR PAYMENT GATEWAY MIDTRANS
-- Project : ChiNauTIX (concert_ticketing)
-- Catatan : File ini HANYA menambah tabel baru.
--           Tidak menghapus / mengubah data yang sudah ada.
-- Jalankan: npm run migrate:midtrans  (dari folder backend)
-- =====================================================================

CREATE TABLE IF NOT EXISTS midtrans_transactions (
  id INT NOT NULL AUTO_INCREMENT,
  order_id INT NOT NULL COMMENT 'Relasi ke orders.id (order internal project)',
  user_id INT NOT NULL COMMENT 'Relasi ke users.id (pemilik order)',
  midtrans_order_id VARCHAR(64) NOT NULL COMMENT 'order_id unik yang dikirim ke Midtrans',
  transaction_id VARCHAR(120) DEFAULT NULL COMMENT 'transaction_id dari Midtrans',
  snap_token VARCHAR(255) DEFAULT NULL,
  snap_redirect_url TEXT DEFAULT NULL,
  gross_amount DECIMAL(15, 2) NOT NULL COMMENT 'Nominal yang dibayar (dari database, bukan frontend)',
  payment_type VARCHAR(50) DEFAULT NULL COMMENT 'contoh: bank_transfer, qris, gopay, credit_card',
  transaction_status VARCHAR(30) NOT NULL DEFAULT 'pending' COMMENT 'pending/settlement/capture/deny/cancel/expire/failure',
  fraud_status VARCHAR(30) DEFAULT NULL,
  status_code VARCHAR(10) DEFAULT NULL,
  raw_response LONGTEXT DEFAULT NULL COMMENT 'Payload mentah Midtrans untuk audit',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  paid_at DATETIME DEFAULT NULL,
  expires_at DATETIME DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_midtrans_order_id (midtrans_order_id),
  KEY idx_midtrans_order (order_id),
  KEY idx_midtrans_user (user_id),
  KEY idx_midtrans_status (transaction_status),
  CONSTRAINT fk_midtrans_order FOREIGN KEY (order_id) REFERENCES orders (id) ON DELETE CASCADE,
  CONSTRAINT fk_midtrans_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
