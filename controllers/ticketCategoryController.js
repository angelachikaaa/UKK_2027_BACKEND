// controllers/ticketCategoryController.js
// CRUD Kategori Tiket (VIP, Regular, dll) per event + kuota tiket

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

async function checkEventOwnership(req, eventId) {
  const [rows] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
  if (rows.length === 0) return { error: 'Event tidak ditemukan', code: 404 };

  const event = rows[0];
  if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
    return { error: 'Anda tidak berhak mengelola kategori tiket event ini', code: 403 };
  }
  return { event };
}

// GET /api/events/:eventId/ticket-categories
async function getTicketCategories(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM ticket_categories WHERE event_id = ? ORDER BY price DESC', [req.params.eventId]);
    return success(res, 200, 'Daftar kategori tiket', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil kategori tiket', err.message);
  }
}

// POST /api/events/:eventId/ticket-categories  (organizer pemilik/admin)
async function createTicketCategory(req, res) {
  try {
    const { eventId } = req.params;
    const { name, description, price, quota, sales_start, sales_end } = req.body;

    if (!name || price === undefined || quota === undefined) {
      return fail(res, 400, 'Nama, harga, dan kuota wajib diisi');
    }

    const check = await checkEventOwnership(req, eventId);
    if (check.error) return fail(res, check.code, check.error);

    const [result] = await pool.query(
      `INSERT INTO ticket_categories (event_id, name, description, price, quota, sales_start, sales_end)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [eventId, name, description || null, price, quota, sales_start || null, sales_end || null],
    );

    const [rows] = await pool.query('SELECT * FROM ticket_categories WHERE id = ?', [result.insertId]);
    return success(res, 201, 'Kategori tiket berhasil ditambahkan', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal menambahkan kategori tiket', err.message);
  }
}

// PUT /api/ticket-categories/:id  (organizer pemilik/admin)
async function updateTicketCategory(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM ticket_categories WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Kategori tiket tidak ditemukan');

    const tc = existingRows[0];
    const check = await checkEventOwnership(req, tc.event_id);
    if (check.error) return fail(res, check.code, check.error);

    const { name, description, price, quota, sales_start, sales_end } = req.body;

    if (quota !== undefined && Number(quota) < tc.sold) {
      return fail(res, 400, `Kuota tidak boleh kurang dari jumlah tiket yang sudah terjual (${tc.sold})`);
    }

    await pool.query(`UPDATE ticket_categories SET name=?, description=?, price=?, quota=?, sales_start=?, sales_end=? WHERE id=?`, [
      name || tc.name,
      description !== undefined ? description : tc.description,
      price !== undefined ? price : tc.price,
      quota !== undefined ? quota : tc.quota,
      sales_start !== undefined ? sales_start : tc.sales_start,
      sales_end !== undefined ? sales_end : tc.sales_end,
      id,
    ]);

    const [rows] = await pool.query('SELECT * FROM ticket_categories WHERE id = ?', [id]);
    return success(res, 200, 'Kategori tiket berhasil diperbarui', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal memperbarui kategori tiket', err.message);
  }
}

// DELETE /api/ticket-categories/:id  (organizer pemilik/admin)
async function deleteTicketCategory(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM ticket_categories WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Kategori tiket tidak ditemukan');

    const tc = existingRows[0];
    const check = await checkEventOwnership(req, tc.event_id);
    if (check.error) return fail(res, check.code, check.error);

    if (tc.sold > 0) {
      return fail(res, 409, 'Kategori tiket tidak bisa dihapus karena sudah ada tiket terjual');
    }

    await pool.query('DELETE FROM ticket_categories WHERE id = ?', [id]);
    return success(res, 200, 'Kategori tiket berhasil dihapus');
  } catch (err) {
    return fail(res, 500, 'Gagal menghapus kategori tiket', err.message);
  }
}

module.exports = { getTicketCategories, createTicketCategory, updateTicketCategory, deleteTicketCategory };
