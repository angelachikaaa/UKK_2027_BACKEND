// controllers/paymentController.js
// Upload bukti bayar (user) + verifikasi pembayaran (admin)
// Saat pembayaran diverifikasi -> sold pada ticket_categories bertambah & e-tiket dibuat

const { v4: uuidv4 } = require('uuid');
const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const { uploadToSupabase } = require('../utils/supabaseUpload');

// GET /api/payment-methods  (public)
async function getPaymentMethods(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM payment_methods WHERE is_active = 1');
    return success(res, 200, 'Metode pembayaran tersedia', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil metode pembayaran', err.message);
  }
}

// POST /api/orders/:orderId/payments  (user, multipart field: proof)
async function uploadPaymentProof(req, res) {
  try {
    const { orderId } = req.params;
    const { payment_method_id } = req.body;

    const [orderRows] = await pool.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orderRows[0];
    if (order.user_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak mengunggah bukti bayar untuk pesanan ini');
    }
    if (order.status !== 'pending') {
      return fail(res, 400, `Pesanan berstatus '${order.status}', tidak bisa diunggah bukti bayar`);
    }
    if (!req.file) {
      return fail(res, 400, 'Bukti pembayaran wajib diupload');
    }

    const proofUrl = await uploadToSupabase(req.file, 'payments/proofs');

    const [result] = await pool.query('INSERT INTO payments (order_id, payment_method_id, amount, payment_proof_url, status) VALUES (?, ?, ?, ?, ?)', [orderId, payment_method_id || null, order.total_amount, proofUrl, 'pending']);

    await pool.query('UPDATE orders SET status = ? WHERE id = ?', ['waiting_verification', orderId]);

    return success(res, 201, 'Bukti pembayaran berhasil diunggah, menunggu verifikasi admin', {
      payment_id: result.insertId,
      payment_proof_url: proofUrl,
    });
  } catch (err) {
    return fail(res, 500, 'Gagal mengunggah bukti pembayaran', err.message);
  }
}

// GET /api/payments  (admin - daftar pembayaran yang perlu diverifikasi)
async function getPayments(req, res) {
  try {
    const { status } = req.query;
    let query = `
      SELECT p.*, o.order_code, o.user_id, u.name AS buyer_name, e.title AS event_title
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      JOIN users u ON u.id = o.user_id
      JOIN events e ON e.id = o.event_id
      WHERE 1=1
    `;
    const params = [];
    if (status) {
      query += ' AND p.status = ?';
      params.push(status);
    }
    query += ' ORDER BY p.created_at DESC';

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Daftar pembayaran', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil daftar pembayaran', err.message);
  }
}

// PATCH /api/payments/:id/verify  (admin only)
// body: { action: 'verify' | 'reject', note }
async function verifyPayment(req, res) {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { action, note } = req.body;

    if (!['verify', 'reject'].includes(action)) {
      conn.release();
      return fail(res, 400, "action harus 'verify' atau 'reject'");
    }

    const [paymentRows] = await conn.query('SELECT * FROM payments WHERE id = ?', [id]);
    if (paymentRows.length === 0) {
      conn.release();
      return fail(res, 404, 'Data pembayaran tidak ditemukan');
    }
    const payment = paymentRows[0];

    if (payment.status !== 'pending') {
      conn.release();
      return fail(res, 400, `Pembayaran sudah berstatus '${payment.status}'`);
    }

    await conn.beginTransaction();

    if (action === 'reject') {
      await conn.query('UPDATE payments SET status = ?, verified_by = ?, verified_at = NOW() WHERE id = ?', ['rejected', req.user.id, id]);
      await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['rejected', payment.order_id]);

      await conn.query('INSERT INTO notifications (user_id, title, message, type) SELECT user_id, ?, ?, ? FROM orders WHERE id = ?', [
        'Pembayaran Ditolak',
        note || 'Bukti pembayaran Anda ditolak oleh admin. Silakan hubungi CS.',
        'payment',
        payment.order_id,
      ]);

      await conn.commit();
      conn.release();
      return success(res, 200, 'Pembayaran ditolak');
    }

    // action === 'verify'
    await conn.query('UPDATE payments SET status = ?, verified_by = ?, verified_at = NOW(), paid_at = NOW() WHERE id = ?', ['verified', req.user.id, id]);
    await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['paid', payment.order_id]);

    // Ambil order + items untuk generate e-tiket
    const [orderRows] = await conn.query('SELECT * FROM orders WHERE id = ?', [payment.order_id]);
    const order = orderRows[0];

    const [items] = await conn.query('SELECT * FROM order_items WHERE order_id = ?', [payment.order_id]);

    const generatedTickets = [];
    for (const item of items) {
      // update jumlah terjual di kategori tiket
      await conn.query('UPDATE ticket_categories SET sold = sold + ? WHERE id = ?', [item.quantity, item.ticket_category_id]);

      // generate 1 baris tiket per quantity (agar tiap tiket punya kode unik sendiri)
      for (let i = 0; i < item.quantity; i++) {
        const ticketCode = `TIX-${uuidv4().split('-')[0].toUpperCase()}`;
        await conn.query(
          `INSERT INTO tickets (ticket_code, order_item_id, event_id, ticket_category_id, user_id)
           VALUES (?, ?, ?, ?, ?)`,
          [ticketCode, item.id, order.event_id, item.ticket_category_id, order.user_id],
        );
        generatedTickets.push(ticketCode);
      }
    }

    await conn.query('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)', [
      order.user_id,
      'Pembayaran Terverifikasi',
      `Pembayaran untuk pesanan ${order.order_code} telah diverifikasi. E-tiket Anda sudah tersedia.`,
      'payment',
    ]);

    await conn.commit();
    conn.release();

    return success(res, 200, 'Pembayaran berhasil diverifikasi, e-tiket telah diterbitkan', {
      order_code: order.order_code,
      tickets_generated: generatedTickets,
    });
  } catch (err) {
    await conn.rollback();
    conn.release();
    return fail(res, 500, 'Gagal memverifikasi pembayaran', err.message);
  }
}

module.exports = { getPaymentMethods, uploadPaymentProof, getPayments, verifyPayment };
