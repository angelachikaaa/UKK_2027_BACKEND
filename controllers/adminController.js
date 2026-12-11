const pool = require('../config/db');
const { success, fail } = require('../utils/response');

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

async function verifyOrganizer(req, res) {
  const { id } = req.params;
  const { action } = req.body;

  if (!['active', 'suspended'].includes(action)) {
    return fail(res, 400, 'Action tidak valid. Gunakan "active" atau "suspended"');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query('UPDATE users SET status = ? WHERE id = ? AND role = "organizer"', [action, id]);

    if (action === 'active') {
      await conn.query('UPDATE organizer_profiles SET is_verified = 1, verified_at = NOW() WHERE user_id = ?', [id]);
    } else {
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

async function getUsers(req, res) {
  try {
    const { role, status, search } = req.query;
    const where = [];
    const params = [];

    if (role && ['user', 'organizer', 'admin'].includes(String(role))) {
      where.push('u.role = ?');
      params.push(String(role));
    }
    if (status && ['active', 'pending', 'suspended'].includes(String(status))) {
      where.push('u.status = ?');
      params.push(String(status));
    }
    if (search && String(search).trim()) {
      const keyword = `%${String(search).trim()}%`;
      where.push('(u.name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)');
      params.push(keyword, keyword, keyword);
    }

    const query = `
      SELECT u.id, u.name, u.email, u.phone, u.role, u.status, u.avatar_url, u.created_at,
             COUNT(o.id) AS orders_count,
             COALESCE(SUM(CASE WHEN o.status = 'paid' THEN o.total_amount ELSE 0 END), 0) AS total_spent
      FROM users u
      LEFT JOIN orders o ON o.user_id = u.id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      GROUP BY u.id, u.name, u.email, u.phone, u.role, u.status, u.avatar_url, u.created_at
      ORDER BY u.created_at DESC
    `;

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Data user berhasil diambil', rows);
  } catch (err) {
    console.error('GET USERS ERROR:', err);
    return fail(res, 500, 'Gagal mengambil data user', err.message);
  }
}

module.exports = { getPendingOrganizers, verifyOrganizer, getUsers };
