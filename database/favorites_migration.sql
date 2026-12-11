-- =====================================================================
-- MIGRASI FITUR FAVORIT EVENT (USER)
-- Project : ChiNauTIX (concert_ticketing)
-- Catatan : File ini HANYA menambah tabel baru.
-- Jalankan: npm run migrate:favorites  (dari folder backend)
-- =====================================================================

CREATE TABLE IF NOT EXISTS favorites (
  id INT NOT NULL AUTO_INCREMENT,
  user_id INT NOT NULL COMMENT 'Relasi ke users.id dengan role user',
  event_id INT NOT NULL COMMENT 'Relasi ke events.id',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_favorite_user_event (user_id, event_id),
  KEY idx_favorite_event (event_id),
  CONSTRAINT fk_favorite_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_favorite_event
    FOREIGN KEY (event_id) REFERENCES events (id) ON DELETE CASCADE
) ENGINE = InnoDB DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci;
