// controllers/artistController.js
// CRUD Penyanyi/Artis - hanya admin yang boleh create/update/delete

const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const { uploadToSupabase, deleteFromSupabase } = require('../utils/supabaseUpload');

// GET /api/artists
async function getAllArtists(req, res) {
  try {
    const { search } = req.query;
    let query = 'SELECT * FROM artists';
    const params = [];

    if (search) {
      query += ' WHERE name LIKE ?';
      params.push(`%${search}%`);
    }
    query += ' ORDER BY created_at DESC';

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Daftar artis', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil data artis', err.message);
  }
}

// GET /api/artists/:id
async function getArtistById(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM artists WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return fail(res, 404, 'Artis tidak ditemukan');
    return success(res, 200, 'Detail artis', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil detail artis', err.message);
  }
}

// POST /api/artists  (admin only, multipart/form-data field: photo)
async function createArtist(req, res) {
  try {
    const { name, bio, genre, country } = req.body;
    if (!name) return fail(res, 400, 'Nama artis wajib diisi');

    let photo_url = null;
    if (req.file) {
      photo_url = await uploadToSupabase(req.file, 'artists');
    }

    const [result] = await pool.query('INSERT INTO artists (name, bio, photo_url, genre, country) VALUES (?, ?, ?, ?, ?)', [name, bio || null, photo_url, genre || null, country || null]);

    const [rows] = await pool.query('SELECT * FROM artists WHERE id = ?', [result.insertId]);
    return success(res, 201, 'Artis berhasil ditambahkan', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal menambahkan artis', err.message);
  }
}

// PUT /api/artists/:id  (admin only)
async function updateArtist(req, res) {
  try {
    const { id } = req.params;
    const { name, bio, genre, country } = req.body;

    const [existingRows] = await pool.query('SELECT * FROM artists WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Artis tidak ditemukan');

    let photo_url = existingRows[0].photo_url;
    if (req.file) {
      photo_url = await uploadToSupabase(req.file, 'artists');
      await deleteFromSupabase(existingRows[0].photo_url);
    }

    await pool.query('UPDATE artists SET name = ?, bio = ?, photo_url = ?, genre = ?, country = ? WHERE id = ?', [
      name || existingRows[0].name,
      bio !== undefined ? bio : existingRows[0].bio,
      photo_url,
      genre !== undefined ? genre : existingRows[0].genre,
      country !== undefined ? country : existingRows[0].country,
      id,
    ]);

    const [rows] = await pool.query('SELECT * FROM artists WHERE id = ?', [id]);
    return success(res, 200, 'Artis berhasil diperbarui', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal memperbarui artis', err.message);
  }
}

// DELETE /api/artists/:id  (admin only)
async function deleteArtist(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM artists WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Artis tidak ditemukan');

    await pool.query('DELETE FROM artists WHERE id = ?', [id]);
    await deleteFromSupabase(existingRows[0].photo_url);

    return success(res, 200, 'Artis berhasil dihapus');
  } catch (err) {
    return fail(res, 500, 'Gagal menghapus artis', err.message);
  }
}

module.exports = { getAllArtists, getArtistById, createArtist, updateArtist, deleteArtist };
