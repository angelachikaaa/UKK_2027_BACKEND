// controllers/ticketController.js
// E-tiket milik user & validasi/check-in tiket saat masuk venue (organizer/admin)

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

// GET /api/tickets/mine  (user)
async function getMyTickets(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT t.*, e.title AS event_title, e.event_date, e.poster_url, tc.name AS ticket_category_name
       FROM tickets t
       JOIN events e ON e.id = t.event_id
       JOIN ticket_categories tc ON tc.id = t.ticket_category_id
       JOIN order_items oi ON oi.id = t.order_item_id
       JOIN orders o ON o.id = oi.order_id
       WHERE t.user_id = ? AND o.status = 'paid'
       ORDER BY t.created_at DESC`,
      [req.user.id],
    );
    return success(res, 200, 'E-tiket saya', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil e-tiket', err.message);
  }
}

// GET /api/tickets/event/:eventId  (organizer pemilik/admin - daftar tiket terjual untuk 1 event)
async function getTicketsByEvent(req, res) {
  try {
    const { eventId } = req.params;

    const [eventRows] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
    if (eventRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = eventRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak melihat tiket event ini');
    }

    const [rows] = await pool.query(
      `SELECT t.*, u.name AS buyer_name, u.email AS buyer_email, tc.name AS ticket_category_name
       FROM tickets t
       JOIN users u ON u.id = t.user_id
       JOIN ticket_categories tc ON tc.id = t.ticket_category_id
       WHERE t.event_id = ?
       ORDER BY t.created_at DESC`,
      [eventId],
    );

    return success(res, 200, 'Daftar tiket terjual', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil daftar tiket', err.message);
  }
}

// POST /api/tickets/validate  (organizer/admin - scan/cek tiket di pintu masuk)
// body: { ticket_code }
async function validateTicket(req, res) {
  try {
    const { ticket_code } = req.body;
    if (!ticket_code) return fail(res, 400, 'ticket_code wajib diisi');

    const [rows] = await pool.query(
      `SELECT t.*, e.title AS event_title, e.organizer_id, tc.name AS ticket_category_name, u.name AS buyer_name
       FROM tickets t
       JOIN events e ON e.id = t.event_id
       JOIN ticket_categories tc ON tc.id = t.ticket_category_id
       JOIN users u ON u.id = t.user_id
       WHERE t.ticket_code = ?`,
      [ticket_code],
    );

    if (rows.length === 0) return fail(res, 404, 'Tiket tidak ditemukan / tidak valid');

    const ticket = rows[0];

    if (req.user.role !== 'admin' && ticket.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak memvalidasi tiket event ini');
    }

    if (ticket.is_used) {
      return fail(res, 409, `Tiket sudah pernah digunakan pada ${ticket.used_at}`);
    }

    await pool.query('UPDATE tickets SET is_used = 1, used_at = NOW() WHERE id = ?', [ticket.id]);

    return success(res, 200, 'Tiket valid, check-in berhasil', {
      ticket_code: ticket.ticket_code,
      event_title: ticket.event_title,
      ticket_category_name: ticket.ticket_category_name,
      buyer_name: ticket.buyer_name,
    });
  } catch (err) {
    return fail(res, 500, 'Gagal memvalidasi tiket', err.message);
  }
}

module.exports = { getMyTickets, getTicketsByEvent, validateTicket };
