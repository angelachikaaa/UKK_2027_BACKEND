// controllers/notificationController.js

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

// GET /api/notifications
async function getMyNotifications(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC', [req.user.id]);
    return success(res, 200, 'Notifikasi saya', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil notifikasi', err.message);
  }
}

// PATCH /api/notifications/:id/read
async function markAsRead(req, res) {
  try {
    const { id } = req.params;
    const [rows] = await pool.query('SELECT * FROM notifications WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (rows.length === 0) return fail(res, 404, 'Notifikasi tidak ditemukan');

    await pool.query('UPDATE notifications SET is_read = 1 WHERE id = ?', [id]);
    return success(res, 200, 'Notifikasi ditandai sudah dibaca');
  } catch (err) {
    return fail(res, 500, 'Gagal memperbarui notifikasi', err.message);
  }
}

module.exports = { getMyNotifications, markAsRead };
