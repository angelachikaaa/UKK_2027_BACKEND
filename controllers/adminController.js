// controllers/adminController.js
const pool = require('../config/db');
const { success, fail } = require('../utils/response');

// GET /api/admin/organizers/pending
// Narik data organizer yang statusnya masih pending
async function getPendingOrganizers(req, res) {
  try {
    const query = `
      SELECT u.id, u.name, u.email, u.phone, u.created_at, 
             op.company_name, op.company_description
      FROM users u
      LEFT JOIN organizer_profiles op ON u.id = op.user_id
      WHERE u.role = 'organizer' AND u.status = 'pending'
    `;
    const [rows] = await pool.query(query);

    return success(res, 200, 'Data organizer pending berhasil diambil', rows);
  } catch (err) {
    console.error('GET PENDING ORGANIZER ERROR:', err);
    return fail(res, 500, 'Gagal mengambil data organizer', err.message);
  }
}

// PATCH /api/admin/organizers/:id/verify
// Proses ACC atau Tolak organizer
async function verifyOrganizer(req, res) {
  const { id } = req.params;
  const { action } = req.body; // 'active' (ACC) atau 'suspended' (Tolak)

  if (!['active', 'suspended'].includes(action)) {
    return fail(res, 400, 'Action tidak valid. Gunakan "active" atau "suspended"');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // 1. Update status user
    await conn.query('UPDATE users SET status = ? WHERE id = ? AND role = "organizer"', [action, id]);

    // 2. Kalau di-ACC (active), update is_verified di tabel organizer_profiles
    if (action === 'active') {
      await conn.query('UPDATE organizer_profiles SET is_verified = 1, verified_at = NOW() WHERE user_id = ?', [id]);
    } else {
      // Kalau ditolak, biarkan unverified
      await conn.query('UPDATE organizer_profiles SET is_verified = 0, verified_at = NULL WHERE user_id = ?', [id]);
    }

    await conn.commit();
    return success(res, 200, `Organizer berhasil di ${action === 'active' ? 'Setujui' : 'Tolak'}`);
  } catch (err) {
    await conn.rollback();
    console.error('VERIFY ORGANIZER ERROR:', err);
    return fail(res, 500, 'Gagal memverifikasi organizer', err.message);
  } finally {
    conn.release();
  }
}

module.exports = { getPendingOrganizers, verifyOrganizer };
