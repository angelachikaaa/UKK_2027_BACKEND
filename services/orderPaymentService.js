// services/orderPaymentService.js
// Satu sumber logika untuk menyelesaikan pembayaran order:
// - mengubah status order menjadi paid (idempotent)
// - mencatat pembayaran
// - mengurangi kuota tiket (sold + qty)
// - menerbitkan e-tiket
// - mengirim notifikasi ke user
//
// Dipakai oleh verifikasi manual (paymentController) dan webhook Midtrans.

const { v4: uuidv4 } = require('uuid');

async function completeOrderPayment(conn, { orderId, paymentId = null, verifiedBy = null, source = 'manual' }) {
  // Kunci order supaya webhook & verifikasi manual tidak memproses dua kali.
  const [orderRows] = await conn.query('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
  if (orderRows.length === 0) {
    const err = new Error('Pesanan tidak ditemukan');
    err.code = 'ORDER_NOT_FOUND';
    throw err;
  }

  const order = orderRows[0];

  // Idempotent: kalau sudah lunas, jangan kurangi stok / terbitkan tiket lagi.
  if (order.status === 'paid') {
    return { alreadyPaid: true, order, tickets: [] };
  }

  await conn.query('UPDATE orders SET status = ? WHERE id = ?', ['paid', order.id]);

  if (paymentId) {
    await conn.query('UPDATE payments SET status = ?, verified_by = ?, verified_at = NOW(), paid_at = NOW() WHERE id = ?', [
      'verified',
      verifiedBy,
      paymentId,
    ]);
  } else {
    // Pembayaran otomatis (Midtrans) tetap dicatat di tabel payments
    // supaya riwayat & laporan yang sudah ada ikut menampilkannya.
    await conn.query(
      `INSERT INTO payments
        (order_id, payment_method_id, amount, payment_proof_url, status, verified_by, verified_at, paid_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
      [order.id, null, order.total_amount, null, 'verified', verifiedBy],
    );
  }

  const [items] = await conn.query('SELECT * FROM order_items WHERE order_id = ?', [order.id]);
  const generatedTickets = [];

  for (const item of items) {
    // Stok BARU berkurang setelah pembayaran benar-benar diterima.
    await conn.query('UPDATE ticket_categories SET sold = sold + ? WHERE id = ?', [item.quantity, item.ticket_category_id]);

    for (let i = 0; i < item.quantity; i += 1) {
      const ticketCode = `TIX-${uuidv4().split('-')[0].toUpperCase()}`;
      await conn.query(
        'INSERT INTO tickets (ticket_code, order_item_id, event_id, ticket_category_id, user_id) VALUES (?, ?, ?, ?, ?)',
        [ticketCode, item.id, order.event_id, item.ticket_category_id, order.user_id],
      );
      generatedTickets.push(ticketCode);
    }
  }

  const sourceLabel = source === 'midtrans' ? 'Midtrans' : 'manual';
  await conn.query('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)', [
    order.user_id,
    'Pembayaran Terverifikasi',
    `Pembayaran ${sourceLabel} untuk pesanan ${order.order_code} telah diterima. E-tiket Anda sudah tersedia.`,
    'payment',
  ]);

  return { alreadyPaid: false, order, tickets: generatedTickets };
}

module.exports = { completeOrderPayment };
