// services/midtransService.js
// Logika inti pemrosesan status Midtrans.
// Dipakai oleh webhook, endpoint cek status, dan sinkronisasi manual.

const pool = require('../config/db');
const { getConfig, createCoreApi, amountEquals } = require('../utils/midtrans');
const { completeOrderPayment } = require('./orderPaymentService');
const { getOrganizerMidtransConfigByMidtransOrderId } = require('./organizerMidtransService');

function isOrganizerTableMissing(err) {
  return err?.code === 'ER_NO_SUCH_TABLE' || /organizer_midtrans_settings.*doesn't exist/i.test(err?.message || '');
}

/**
 * Kredensial yang dipakai untuk transaksi tertentu:
 * - akun Midtrans organizer event, kalau sudah diatur;
 * - fallback akun platform untuk transaksi lama sebelum fitur organizer.
 */
async function resolveMidtransConfig(midtransOrderId) {
  try {
    const organizerConfig = await getOrganizerMidtransConfigByMidtransOrderId(midtransOrderId);
    if (organizerConfig) return organizerConfig;
  } catch (err) {
    if (!isOrganizerTableMissing(err)) throw err;
  }

  const platformConfig = getConfig();
  if (!platformConfig.serverKey) {
    const err = new Error('Midtrans belum dikonfigurasi untuk organizer event ini');
    err.code = 'MIDTRANS_NOT_CONFIGURED';
    throw err;
  }
  return platformConfig;
}

/**
 * Terjemahkan status Midtrans menjadi status order internal.
 * capture + fraud accept dianggap settlement.
 */
function resolveEffectiveStatus(transactionStatus, fraudStatus) {
  if (transactionStatus === 'capture') {
    if (fraudStatus === 'accept') return 'settlement';
    if (fraudStatus === 'deny') return 'deny';
    return 'pending'; // challenge / menunggu review
  }
  return transactionStatus;
}

const FAILED_ORDER_STATUS = {
  deny: 'rejected',
  cancel: 'cancelled',
  expire: 'expired',
  failure: 'rejected',
};

const FAILED_NOTIFICATION = {
  deny: {
    title: 'Pembayaran Ditolak',
    message: 'Pembayaran Midtrans ditolak oleh penyedia pembayaran. Silakan buat pesanan baru atau hubungi CS.',
  },
  cancel: {
    title: 'Pembayaran Dibatalkan',
    message: 'Transaksi Midtrans dibatalkan. Pesanan Anda tidak dilanjutkan.',
  },
  expire: {
    title: 'Pembayaran Kedaluwarsa',
    message: 'Batas waktu pembayaran Midtrans telah habis. Silakan buat pesanan baru untuk membeli tiket.',
  },
  failure: {
    title: 'Pembayaran Gagal',
    message: 'Pembayaran Midtrans gagal diproses. Silakan coba lagi dengan membuat pesanan baru.',
  },
};

/**
 * Terapkan payload status Midtrans (dari webhook ATAU dari Core API status)
 * ke database. Idempotent dan memvalidasi nominal.
 */
async function applyMidtransStatus(payload) {
  const {
    order_id: midtransOrderId,
    transaction_status: transactionStatus,
    fraud_status: fraudStatus = null,
    status_code: statusCode = null,
    gross_amount: grossAmount,
    transaction_id: transactionId = null,
    payment_type: paymentType = null,
  } = payload || {};

  if (!midtransOrderId || !transactionStatus) {
    const err = new Error('Payload Midtrans tidak lengkap');
    err.code = 'INVALID_PAYLOAD';
    throw err;
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      `SELECT mt.*, o.total_amount AS order_total, o.user_id AS order_user_id, o.status AS order_status
       FROM midtrans_transactions mt
       JOIN orders o ON o.id = mt.order_id
       WHERE mt.midtrans_order_id = ?
       FOR UPDATE`,
      [midtransOrderId],
    );

    if (rows.length === 0) {
      await conn.rollback();
      return { ignored: true, reason: 'TRANSACTION_NOT_FOUND', midtrans_order_id: midtransOrderId };
    }

    const trx = rows[0];

    // VALIDASI NOMINAL: nominal dari Midtrans harus sama dengan yang disimpan
    // di database (bukan angka dari frontend).
    if (
      grossAmount !== undefined &&
      grossAmount !== null &&
      (!amountEquals(grossAmount, trx.gross_amount) || !amountEquals(grossAmount, trx.order_total))
    ) {
      await conn.rollback();
      const err = new Error('Nominal pembayaran Midtrans tidak sesuai dengan total pesanan');
      err.code = 'AMOUNT_MISMATCH';
      throw err;
    }

    const effectiveStatus = resolveEffectiveStatus(transactionStatus, fraudStatus);

    await conn.query(
      `UPDATE midtrans_transactions
       SET transaction_id = COALESCE(?, transaction_id),
           payment_type = COALESCE(?, payment_type),
           transaction_status = ?,
           fraud_status = ?,
           status_code = ?,
           raw_response = ?,
           paid_at = CASE WHEN ? = 'settlement' THEN COALESCE(paid_at, NOW()) ELSE paid_at END
       WHERE id = ?`,
      [
        transactionId,
        paymentType,
        transactionStatus,
        fraudStatus,
        statusCode,
        JSON.stringify(payload),
        effectiveStatus,
        trx.id,
      ],
    );

    // Sudah lunas -> cukup simpan status transaksi, jangan proses ulang tiket.
    if (trx.order_status === 'paid') {
      await conn.commit();
      return {
        ignored: false,
        alreadyPaid: true,
        midtrans_order_id: midtransOrderId,
        transaction_status: transactionStatus,
        order_status: 'paid',
        order_id: trx.order_id,
      };
    }

    if (effectiveStatus === 'settlement') {
      const result = await completeOrderPayment(conn, {
        orderId: trx.order_id,
        source: 'midtrans',
      });

      await conn.commit();
      return {
        ignored: false,
        alreadyPaid: result.alreadyPaid,
        midtrans_order_id: midtransOrderId,
        transaction_status: transactionStatus,
        order_status: 'paid',
        order_id: trx.order_id,
        tickets_generated: result.tickets,
      };
    }

    // Status negatif hanya mengubah order yang masih belum dibayar.
    const failedStatus = FAILED_ORDER_STATUS[effectiveStatus];
    if (failedStatus && trx.order_status === 'pending') {
      await conn.query('UPDATE orders SET status = ? WHERE id = ?', [failedStatus, trx.order_id]);

      const notif = FAILED_NOTIFICATION[effectiveStatus];
      if (notif) {
        await conn.query('INSERT INTO notifications (user_id, title, message, type) VALUES (?, ?, ?, ?)', [
          trx.order_user_id,
          notif.title,
          notif.message,
          'payment',
        ]);
      }
    }

    await conn.commit();
    return {
      ignored: false,
      alreadyPaid: false,
      midtrans_order_id: midtransOrderId,
      transaction_status: transactionStatus,
      effective_status: effectiveStatus,
      order_status: failedStatus && trx.order_status === 'pending' ? failedStatus : trx.order_status,
      order_id: trx.order_id,
    };
  } catch (err) {
    try {
      await conn.rollback();
    } catch (_) {
      // ignore
    }
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Ambil status terbaru langsung dari Midtrans (server-to-server).
 * Frontend TIDAK boleh dipercaya untuk menentukan status pembayaran.
 */
async function fetchAndApplyMidtransStatus(midtransOrderId) {
  const config = await resolveMidtransConfig(midtransOrderId);
  const core = createCoreApi(config);
  const statusResponse = await core.transaction.status(midtransOrderId);
  const applied = await applyMidtransStatus(statusResponse);
  return { statusResponse, applied };
}

/**
 * Expire transaksi Midtrans berdasarkan daftar midtrans_order_id.
 * Dipakai saat order dibatalkan / diganti order pending baru.
 */
async function expireMidtransOrderIds(midtransOrderIds = []) {
  const ids = [...new Set(midtransOrderIds.filter(Boolean))];
  if (ids.length === 0) return { expired: [] };

  const expired = [];
  const failed = [];

  for (const midtransOrderId of ids) {
    try {
      const config = await resolveMidtransConfig(midtransOrderId);
      const core = createCoreApi(config);
      await core.transaction.expire(midtransOrderId);
      await pool.query(
        `UPDATE midtrans_transactions
         SET transaction_status = 'expire', raw_response = ?
         WHERE midtrans_order_id = ? AND transaction_status IN ('pending', 'capture')`,
        [JSON.stringify({ source: 'expire-request', at: new Date().toISOString() }), midtransOrderId],
      );
      expired.push(midtransOrderId);
    } catch (err) {
      // midtrans-client mengembalikan httpStatusCode sebagai string ("404"),
      // jadi harus dinormalisasi sebelum dibandingkan.
      const httpStatus = Number(err?.httpStatusCode || err?.ApiResponse?.status_code);
      // 404/412 = transaksi tidak ada di Midtrans (mis. popup Snap dibuka tetapi
      // metode pembayaran belum pernah dipilih) atau sudah tidak bisa dibatalkan.
      // Tutup baris lokalnya supaya user tidak terjebak di status pending.
      if (httpStatus === 404 || httpStatus === 412) {
        await pool.query(
          `UPDATE midtrans_transactions
           SET transaction_status = 'expire', raw_response = ?
           WHERE midtrans_order_id = ? AND transaction_status IN ('pending', 'capture')`,
          [
            JSON.stringify({
              source: 'expire-request',
              note: 'transaction not found / already expired at Midtrans',
              http_status: httpStatus,
              at: new Date().toISOString(),
            }),
            midtransOrderId,
          ],
        );
        expired.push(midtransOrderId);
        continue;
      }

      console.warn(`[midtrans] gagal expire ${midtransOrderId}:`, err.message);
      failed.push({
        midtrans_order_id: midtransOrderId,
        http_status: Number.isFinite(httpStatus) ? httpStatus : null,
        message: err?.ApiResponse?.status_message || err.message,
      });
    }
  }

  return { expired, failed };
}

/**
 * Batalkan transaksi Midtrans yang masih pending saat user membatalkan order.
 * Dibungkus try/catch oleh pemanggil supaya kegagalan Midtrans tidak
 * menggagalkan proses cancel order di database.
 */
async function expirePendingTransactions(orderId) {
  let midtransOrderIds = [];
  try {
    const [rows] = await pool.query(
      `SELECT midtrans_order_id FROM midtrans_transactions
       WHERE order_id = ? AND transaction_status IN ('pending', 'capture')`,
      [orderId],
    );
    midtransOrderIds = rows.map((row) => row.midtrans_order_id);
  } catch (err) {
    if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
  }

  return expireMidtransOrderIds(midtransOrderIds);
}

module.exports = {
  applyMidtransStatus,
  fetchAndApplyMidtransStatus,
  expirePendingTransactions,
  expireMidtransOrderIds,
  resolveEffectiveStatus,
};
