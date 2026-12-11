-- =====================================================================
-- MIGRASI KREDENSIAL MIDTRANS PER ORGANIZER
-- Project : ChiNauTIX (concert_ticketing)
-- Catatan : File ini HANYA menambah tabel baru.
-- Jalankan: npm run migrate:organizer-midtrans  (dari folder backend)
-- =====================================================================

CREATE TABLE IF NOT EXISTS organizer_midtrans_settings (
  id INT NOT NULL AUTO_INCREMENT,
  organizer_id INT NOT NULL COMMENT 'Relasi ke users.id dengan role organizer',
  client_key VARCHAR(255) NOT NULL COMMENT 'Client Key Midtrans (publik)',
  server_key VARCHAR(255) NOT NULL COMMENT 'Server Key Midtrans (RAHASIA, hanya backend)',
  signature_key VARCHAR(255) DEFAULT NULL COMMENT 'Signature Secret Key untuk verifikasi webhook',
  is_production TINYINT(1) NOT NULL DEFAULT 0 COMMENT '0 = sandbox, 1 = production',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_organizer_midtrans (organizer_id),
  CONSTRAINT fk_organizer_midtrans_user
    FOREIGN KEY (organizer_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
