// controllers/venueController.js
// CRUD Lokasi/Venue konser - admin only untuk write

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

// GET /api/venues
async function getAllVenues(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM venues ORDER BY created_at DESC');
    return success(res, 200, 'Daftar venue', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil data venue', err.message);
  }
}

// GET /api/venues/:id
async function getVenueById(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM venues WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return fail(res, 404, 'Venue tidak ditemukan');
    return success(res, 200, 'Detail venue', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil detail venue', err.message);
  }
}

// POST /api/venues  (admin only)
async function createVenue(req, res) {
  try {
    const { name, address, city, province, capacity, map_url } = req.body;
    if (!name || !address || !city) {
      return fail(res, 400, 'Nama, alamat, dan kota wajib diisi');
    }

    const [result] = await pool.query('INSERT INTO venues (name, address, city, province, capacity, map_url) VALUES (?, ?, ?, ?, ?, ?)', [name, address, city, province || null, capacity || null, map_url || null]);

    const [rows] = await pool.query('SELECT * FROM venues WHERE id = ?', [result.insertId]);
    return success(res, 201, 'Venue berhasil ditambahkan', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal menambahkan venue', err.message);
  }
}

// PUT /api/venues/:id  (admin only)
async function updateVenue(req, res) {
  try {
    const { id } = req.params;
    const { name, address, city, province, capacity, map_url } = req.body;

    const [existingRows] = await pool.query('SELECT * FROM venues WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Venue tidak ditemukan');

    const v = existingRows[0];
    await pool.query('UPDATE venues SET name=?, address=?, city=?, province=?, capacity=?, map_url=? WHERE id=?', [
      name || v.name,
      address || v.address,
      city || v.city,
      province !== undefined ? province : v.province,
      capacity !== undefined ? capacity : v.capacity,
      map_url !== undefined ? map_url : v.map_url,
      id,
    ]);

    const [rows] = await pool.query('SELECT * FROM venues WHERE id = ?', [id]);
    return success(res, 200, 'Venue berhasil diperbarui', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal memperbarui venue', err.message);
  }
}

// DELETE /api/venues/:id  (admin only)
async function deleteVenue(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM venues WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Venue tidak ditemukan');

    await pool.query('DELETE FROM venues WHERE id = ?', [id]);
    return success(res, 200, 'Venue berhasil dihapus');
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return fail(res, 409, 'Venue tidak bisa dihapus karena masih dipakai oleh event');
    }
    return fail(res, 500, 'Gagal menghapus venue', err.message);
  }
}

module.exports = { getAllVenues, getVenueById, createVenue, updateVenue, deleteVenue };
