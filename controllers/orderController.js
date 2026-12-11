const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const { expirePendingTransactions, expireMidtransOrderIds } = require('../services/midtransService');

function generateOrderCode() {
  const rand = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `ORD-${Date.now()}-${rand}`;
}

async function createOrder(req, res) {
  const conn = await pool.getConnection();
  try {
    const { event_id, items } = req.body;

    if (!event_id || !Array.isArray(items) || items.length === 0) {
      conn.release();
      return fail(res, 400, 'event_id dan minimal 1 item tiket wajib diisi');
    }

    const [eventRows] = await conn.query('SELECT * FROM events WHERE id = ?', [event_id]);
    if (eventRows.length === 0) {
      conn.release();
      return fail(res, 404, 'Event tidak ditemukan');
    }
    const event = eventRows[0];

    if (event.sales_status !== 'open') {
      conn.release();
      return fail(res, 400, 'Penjualan tiket untuk event ini sedang tidak dibuka');
    }

    let previousMidtransOrderIds = [];
    try {
      const [oldTrx] = await conn.query(
        `SELECT mt.midtrans_order_id
         FROM midtrans_transactions mt
         JOIN orders o ON o.id = mt.order_id
         WHERE o.user_id = ? AND o.status = 'pending'
           AND mt.transaction_status IN ('pending', 'capture')`,
        [req.user.id],
      );
      previousMidtransOrderIds = oldTrx.map((row) => row.midtrans_order_id);
    } catch (trxErr) {
      if (trxErr.code !== 'ER_NO_SUCH_TABLE') throw trxErr;
    }

    await conn.beginTransaction();

    await conn.query('DELETE FROM orders WHERE user_id = ? AND status = "pending"', [req.user.id]);

    let subtotalAmount = 0;
    const validatedItems = [];

    for (const item of items) {
      const [tcRows] = await conn.query('SELECT * FROM ticket_categories WHERE id = ? AND event_id = ? FOR UPDATE', [item.ticket_category_id, event_id]);
      if (tcRows.length === 0) {
        await conn.rollback();
        conn.release();
        return fail(res, 404, `Kategori tiket id ${item.ticket_category_id} tidak ditemukan`);
      }
      const tc = tcRows[0];
      const qty = Number(item.quantity) || 0;
      const available = tc.quota - tc.sold;

      if (qty > available) {
        await conn.rollback();
        conn.release();
        return fail(res, 400, `Stok tiket "${tc.name}" tidak cukup. Sisa: ${available}`);
      }
      const subtotal = Number(tc.price) * qty;
      subtotalAmount += subtotal;
      validatedItems.push({ ticket_category_id: tc.id, quantity: qty, price: tc.price, subtotal });
    }

    const adminFee = 2500;
    const taxAmount = 0;

    const totalAmount = subtotalAmount + adminFee;

    const orderCode = generateOrderCode();

    const [orderResult] = await conn.query('INSERT INTO orders (order_code, user_id, event_id, total_amount, tax_amount, admin_fee, status) VALUES (?, ?, ?, ?, ?, ?, ?)', [
      orderCode,
      req.user.id,
      event_id,
      totalAmount,
      taxAmount,
      adminFee,
      'pending',
    ]);

    const orderId = orderResult.insertId;

    for (const it of validatedItems) {
      await conn.query('INSERT INTO order_items (order_id, ticket_category_id, quantity, price, subtotal) VALUES (?, ?, ?, ?, ?)', [orderId, it.ticket_category_id, it.quantity, it.price, it.subtotal]);
    }

    await conn.commit();
    conn.release();

    if (previousMidtransOrderIds.length > 0) {
      try {
        await expireMidtransOrderIds(previousMidtransOrderIds);
      } catch (midtransErr) {
        console.warn('[createOrder] gagal expire transaksi Midtrans lama:', midtransErr.message);
      }
    }

    return success(res, 201, 'Pesanan berhasil dibuat', {
      order_id: orderId,
      order_code: orderCode,
      total_amount: totalAmount,
      status: 'pending',
    });
  } catch (err) {
    await conn.rollback();
    conn.release();
    return fail(res, 500, 'Gagal membuat pesanan', err.message);
  }
}

async function getMyOrders(req, res) {
  try {
    const [orders] = await pool.query(
      `SELECT o.*, e.title AS event_title, e.poster_url, e.event_date
       FROM orders o JOIN events e ON e.id = o.event_id
       WHERE o.user_id = ? ORDER BY o.created_at DESC`,
      [req.user.id],
    );
    return success(res, 200, 'Riwayat pesanan', orders);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil riwayat pesanan', err.message);
  }
}

async function getAllOrders(req, res) {
  try {
    const { status, event_id } = req.query;

    let query = `
      SELECT o.*, u.name AS buyer_name, u.email AS buyer_email, e.title AS event_title, e.organizer_id
      FROM orders o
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
      query += ' AND o.status = ?';
      params.push(status);
    }
    if (event_id) {
      query += ' AND o.event_id = ?';
      params.push(event_id);
    }

    query += ' ORDER BY o.created_at DESC';

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Daftar pesanan', rows);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil daftar pesanan', err.message);
  }
}

async function getOrderById(req, res) {
  try {
    const { id } = req.params;
    const [orders] = await pool.query(
      `SELECT o.*, u.name AS buyer_name, u.email AS buyer_email, e.title AS event_title, e.organizer_id,
              v.name AS venue_name, e.event_date
       FROM orders o
       JOIN users u ON u.id = o.user_id
       JOIN events e ON e.id = o.event_id
       JOIN venues v ON v.id = e.venue_id
       WHERE o.id = ?`,
      [id],
    );
    if (orders.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orders[0];

    const isOwner = order.user_id === req.user.id;
    const isOrganizerOwner = req.user.role === 'organizer' && order.organizer_id === req.user.id;
    if (!isOwner && !isOrganizerOwner && req.user.role !== 'admin') {
      return fail(res, 403, 'Anda tidak berhak melihat pesanan ini');
    }

    const [items] = await pool.query(
      `SELECT oi.*, tc.name AS ticket_category_name
       FROM order_items oi JOIN ticket_categories tc ON tc.id = oi.ticket_category_id
       WHERE oi.order_id = ?`,
      [id],
    );

    const [payments] = await pool.query('SELECT * FROM payments WHERE order_id = ? ORDER BY created_at DESC', [id]);

    let tickets = [];
    try {
      const [ticketRows] = await pool.query(
        `SELECT t.id, t.ticket_code, t.order_item_id, t.ticket_category_id,
                t.is_used, t.used_at, t.created_at,
                tc.name AS ticket_category_name
         FROM tickets t
         JOIN order_items oi ON oi.id = t.order_item_id
         JOIN ticket_categories tc ON tc.id = t.ticket_category_id
         WHERE oi.order_id = ?
         ORDER BY t.id`,
        [id],
      );
      tickets = ticketRows;
    } catch (ticketErr) {
      if (ticketErr.code !== 'ER_NO_SUCH_TABLE') throw ticketErr;
    }

    let midtransTransactions = [];
    try {
      const [trxRows] = await pool.query(
        `SELECT id, midtrans_order_id, transaction_id, gross_amount, payment_type,
                transaction_status, fraud_status, status_code, snap_redirect_url,
                created_at, paid_at, expires_at
         FROM midtrans_transactions
         WHERE order_id = ?
         ORDER BY created_at DESC`,
        [id],
      );
      midtransTransactions = trxRows;
    } catch (trxErr) {
      if (trxErr.code !== 'ER_NO_SUCH_TABLE') throw trxErr;
    }

    return success(res, 200, 'Detail pesanan', {
      ...order,
      items,
      payments,
      tickets,
      midtrans_transactions: midtransTransactions,
    });
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil detail pesanan', err.message);
  }
}

async function cancelOrder(req, res) {
  const { id } = req.params;
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();

    const [orders] = await conn.query('SELECT * FROM orders WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (orders.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orders[0];
    if (order.status !== 'pending' && order.status !== 'waiting_verification') {
      return fail(res, 400, 'Pesanan dengan status ini tidak bisa dibatalkan');
    }

    await conn.query('UPDATE orders SET status = "cancelled" WHERE id = ?', [id]);

    await conn.commit();

    try {
      await expirePendingTransactions(id);
    } catch (midtransErr) {
      console.warn('[cancelOrder] gagal expire transaksi Midtrans:', midtransErr.message);
    }

    return success(res, 200, 'Pesanan berhasil dibatalkan');
  } catch (err) {
    await conn.rollback();
    return fail(res, 500, 'Gagal membatalkan pesanan', err.message);
  } finally {
    conn.release();
  }
}

async function deleteOrderHistory(req, res) {
  const { id } = req.params;
  try {
    const [orders] = await pool.query('SELECT * FROM orders WHERE id = ? AND user_id = ?', [id, req.user.id]);
    if (orders.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orders[0];
    const deletableStatuses = ['paid', 'cancelled', 'rejected', 'expired'];
    if (!deletableStatuses.includes(order.status)) {
      return fail(res, 400, 'Pesanan yang masih aktif tidak bisa dihapus. Batalkan dulu jika ingin menghapus.');
    }

    await pool.query('DELETE FROM orders WHERE id = ?', [id]);

    return success(res, 200, 'Riwayat pesanan berhasil dihapus');
  } catch (err) {
    return fail(res, 500, 'Gagal menghapus riwayat pesanan', err.message);
  }
}

module.exports = {
  createOrder,
  getMyOrders,
  getAllOrders,
  getOrderById,
  cancelOrder,
  deleteOrderHistory,
};
