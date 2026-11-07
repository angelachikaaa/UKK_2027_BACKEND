// controllers/categoryController.js
// CRUD Kategori Event (contoh: World Tour, Music Festival) - admin only untuk write

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

// GET /api/categories
async function getAllCategories(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM categories ORDER BY name ASC');
    return success(res, 200, 'Daftar kategori', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil kategori', err.message);
  }
}

// GET /api/categories/:id
async function getCategoryById(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM categories WHERE id = ?', [req.params.id]);
    if (rows.length === 0) return fail(res, 404, 'Kategori tidak ditemukan');
    return success(res, 200, 'Detail kategori', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil detail kategori', err.message);
  }
}

// POST /api/categories  (admin only)
async function createCategory(req, res) {
  try {
    const { name, description } = req.body;
    if (!name) return fail(res, 400, 'Nama kategori wajib diisi');

    const slug = slugify(name);

    const [result] = await pool.query('INSERT INTO categories (name, slug, description) VALUES (?, ?, ?)', [name, slug, description || null]);

    const [rows] = await pool.query('SELECT * FROM categories WHERE id = ?', [result.insertId]);
    return success(res, 201, 'Kategori berhasil ditambahkan', rows[0]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return fail(res, 409, 'Nama kategori sudah ada');
    return fail(res, 500, 'Gagal menambahkan kategori', err.message);
  }
}

// PUT /api/categories/:id  (admin only)
async function updateCategory(req, res) {
  try {
    const { id } = req.params;
    const { name, description } = req.body;

    const [existingRows] = await pool.query('SELECT * FROM categories WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Kategori tidak ditemukan');

    const newName = name || existingRows[0].name;
    const slug = name ? slugify(name) : existingRows[0].slug;

    await pool.query('UPDATE categories SET name = ?, slug = ?, description = ? WHERE id = ?', [newName, slug, description !== undefined ? description : existingRows[0].description, id]);

    const [rows] = await pool.query('SELECT * FROM categories WHERE id = ?', [id]);
    return success(res, 200, 'Kategori berhasil diperbarui', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal memperbarui kategori', err.message);
  }
}

// DELETE /api/categories/:id  (admin only)
async function deleteCategory(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM categories WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Kategori tidak ditemukan');

    await pool.query('DELETE FROM categories WHERE id = ?', [id]);
    return success(res, 200, 'Kategori berhasil dihapus');
  } catch (err) {
    if (err.code === 'ER_ROW_IS_REFERENCED_2') {
      return fail(res, 409, 'Kategori tidak bisa dihapus karena masih dipakai oleh event');
    }
    return fail(res, 500, 'Gagal menghapus kategori', err.message);
  }
}

module.exports = { getAllCategories, getCategoryById, createCategory, updateCategory, deleteCategory };
