const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const { uploadToSupabase } = require('../utils/supabaseUpload');
const { completeOrderPayment } = require('../services/orderPaymentService');

async function getPaymentMethods(req, res) {
  try {
    const { orderId } = req.params;

    const [orderRows] = await pool.query(
      `
      SELECT e.organizer_id FROM orders o 
      JOIN events e ON e.id = o.event_id 
      WHERE o.id = ?`,
      [orderId],
    );

    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');
    const organizerId = orderRows[0].organizer_id;

    const [rows] = await pool.query('SELECT * FROM payment_methods WHERE is_active = 1 AND organizer_id = ?', [organizerId]);

    return success(res, 200, 'Metode pembayaran organizer', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil metode pembayaran', err.message);
  }
}

const MAX_PROOF_BYTES = 5 * 1024 * 1024;

async function uploadPaymentProof(req, res) {
  let conn = null;
  try {
    const { orderId } = req.params;
    const { payment_method_id } = req.body;

    const [orderRows] = await pool.query('SELECT * FROM orders WHERE id = ?', [orderId]);
    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orderRows[0];
    if (order.user_id !== req.user.id) return fail(res, 403, 'Anda tidak berhak mengunggah bukti bayar untuk pesanan ini');
    if (order.status !== 'pending') return fail(res, 400, `Pesanan berstatus '${order.status}', tidak bisa diunggah bukti bayar`);
    if (!req.file) {
      console.warn('[uploadPaymentProof] req.file kosong', {
        contentType: req.headers['content-type'],
        bodyKeys: Object.keys(req.body || {}),
        files: req.files ? Object.keys(req.files) : null,
      });
      return fail(res, 400, 'Bukti pembayaran wajib diupload');
    }

    if (req.file.size > MAX_PROOF_BYTES) {
      return fail(res, 413, 'Ukuran bukti pembayaran terlalu besar (maksimal 5 MB). Silakan pilih foto lain atau kompres dulu.');
    }

    const methodId = Number.parseInt(payment_method_id, 10);
    let validMethodId = null;
    if (Number.isFinite(methodId)) {
      const [methodRows] = await pool.query(
        `SELECT pm.id FROM payment_methods pm
         JOIN events e ON e.organizer_id = pm.organizer_id
         WHERE pm.id = ? AND e.id = ? AND pm.is_active = 1`,
        [methodId, order.event_id],
      );
      if (methodRows.length > 0) validMethodId = methodId;
    }

    const proofUrl = await uploadToSupabase(req.file, 'payments/proofs');

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const [result] = await conn.query('INSERT INTO payments (order_id, payment_method_id, amount, payment_proof_url, status) VALUES (?, ?, ?, ?, ?)', [orderId, validMethodId, order.total_amount, proofUrl, 'pending']);
    await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['waiting_verification', orderId]);

    await conn.commit();
    conn.release();
    conn = null;

    return success(res, 201, 'Bukti pembayaran berhasil diunggah, menunggu verifikasi', { payment_id: result.insertId, payment_proof_url: proofUrl });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {}
      conn.release();
    }
    console.error('[uploadPaymentProof] gagal:', err.message);

    const tooLarge = /maximum allowed size|too large|payload too large/i.test(err.message || '');
    return fail(res, tooLarge ? 413 : 500, tooLarge ? 'Ukuran bukti pembayaran melebihi batas storage (maksimal 5 MB).' : 'Gagal mengunggah bukti pembayaran', err.message);
  }
}

async function getPayments(req, res) {
  try {
    const { status } = req.query;
    let query = `
      SELECT p.*, o.order_code, o.user_id, u.name AS buyer_name, e.title AS event_title, e.organizer_id
      FROM payments p
      JOIN orders o ON o.id = p.order_id
      JOIN users u ON u.id = o.user_id
      JOIN events e ON e.id = o.event_id
      WHERE 1=1
    `;
    const params = [];

    if (req.user.role === 'organizer') {
      query += ' AND e.organizer_id = ?';
      params.push(req.user.id);
    }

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

async function verifyPayment(req, res) {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { action, note } = req.body;

    if (!['verify', 'reject'].includes(action)) {
      conn.release();
      return fail(res, 400, "action harus 'verify' atau 'reject'");
    }

    const [paymentRows] = await conn.query(
      `
      SELECT p.*, e.organizer_id, o.status AS order_status, o.order_code
      FROM payments p 
      JOIN orders o ON o.id = p.order_id 
      JOIN events e ON e.id = o.event_id 
      WHERE p.id = ?`,
      [id],
    );

    if (paymentRows.length === 0) {
      conn.release();
      return fail(res, 404, 'Data pembayaran tidak ditemukan');
    }
    const payment = paymentRows[0];

    if (req.user.role !== 'admin' && payment.organizer_id !== req.user.id) {
      conn.release();
      return fail(res, 403, 'Anda tidak berhak memverifikasi pembayaran event ini');
    }

    if (payment.status !== 'pending') {
      conn.release();
      return fail(res, 400, `Pembayaran sudah berstatus '${payment.status}'`);
    }

    if (payment.order_status === 'paid') {
      conn.release();
      return fail(res, 400, 'Pesanan ini sudah lunas dan tidak perlu diverifikasi lagi');
    }

    await conn.beginTransaction();

    if (action === 'reject') {
      await conn.query('UPDATE payments SET status = ?, verified_by = ?, verified_at = NOW() WHERE id = ?', ['rejected', req.user.id, id]);
      await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['rejected', payment.order_id]);
      await conn.query('INSERT INTO notifications (user_id, title, message, type) SELECT user_id, ?, ?, ? FROM orders WHERE id = ?', [
        'Pembayaran Ditolak',
        note || 'Bukti pembayaran Anda ditolak. Silakan hubungi CS.',
        'payment',
        payment.order_id,
      ]);

      await conn.commit();
      conn.release();
      return success(res, 200, 'Pembayaran ditolak');
    }

    const result = await completeOrderPayment(conn, {
      orderId: payment.order_id,
      paymentId: id,
      verifiedBy: req.user.id,
      source: 'manual',
    });

    await conn.commit();
    conn.release();
    return success(res, 200, 'Pembayaran berhasil diverifikasi, e-tiket telah diterbitkan', {
      order_code: result.order.order_code,
      tickets_generated: result.tickets,
    });
  } catch (err) {
    await conn.rollback();
    conn.release();
    return fail(res, 500, 'Gagal memverifikasi pembayaran', err.message);
  }
}

async function getMyPaymentMethods(req, res) {
  try {
    const [rows] = await pool.query('SELECT * FROM payment_methods WHERE organizer_id = ?', [req.user.id]);
    return success(res, 200, 'Rekening saya', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil rekening', err.message);
  }
}

async function addPaymentMethod(req, res) {
  try {
    const { name, type, account_number, account_name } = req.body;
    if (!name || !type) return fail(res, 400, 'Nama bank dan tipe wajib diisi');

    await pool.query('INSERT INTO payment_methods (organizer_id, name, type, account_number, account_name, is_active) VALUES (?, ?, ?, ?, ?, 1)', [req.user.id, name, type, account_number || null, account_name || null]);
    return success(res, 201, 'Rekening berhasil ditambahkan');
  } catch (err) {
    return fail(res, 500, 'Gagal menambah rekening', err.message);
  }
}

async function deletePaymentMethod(req, res) {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM payment_methods WHERE id = ? AND organizer_id = ?', [id, req.user.id]);
    return success(res, 200, 'Rekening berhasil dihapus');
  } catch (err) {
    return fail(res, 500, 'Gagal menghapus rekening', err.message);
  }
}

module.exports = {
  getPaymentMethods,
  uploadPaymentProof,
  getPayments,
  verifyPayment,
  getMyPaymentMethods,
  addPaymentMethod,
  deletePaymentMethod,
};
