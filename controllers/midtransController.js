const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const {
  getConfig,
  createSnap,
  verifyNotificationSignature,
} = require('../utils/midtrans');
const { applyMidtransStatus, fetchAndApplyMidtransStatus, expirePendingTransactions } = require('../services/midtransService');
const {
  getOrganizerMidtransConfig,
  getOrganizerMidtransConfigByMidtransOrderId,
  getOrganizerMidtransSummary,
  saveOrganizerMidtransConfig,
} = require('../services/organizerMidtransService');

function getErrorMessage(err) {
  const api = err?.ApiResponse || err?.apiResponse;
  if (api?.status_message) return api.status_message;
  if (api?.error_messages?.length) return api.error_messages.join(', ');
  const httpStatus = Number(err?.httpStatusCode || api?.status_code);
  if (httpStatus === 401) {
    return 'Midtrans menolak Server Key (401). Pastikan organizer mengisi Server Key hasil "Generate server key", bukan Signature Secret Key, dan mode Sandbox/Production sudah sesuai.';
  }
  if (httpStatus === 403) {
    return 'Server Key ditolak Midtrans (403 Access denied). Key valid tetapi izinnya kurang atau environment salah. Buka dashboard Midtrans > Settings > Access Keys > Payment, lalu pastikan Server Key punya izin "Snap Checkout = Write", "Core API = Read", dan "Expire transaction = Write" pada environment yang sama dengan mode yang dipilih.';
  }
  return err?.message || 'Terjadi kesalahan pada Midtrans';
}

function isTableMissing(err) {
  return err?.code === 'ER_NO_SUCH_TABLE'
    || /midtrans_transactions.*doesn't exist/i.test(err?.message || '')
    || /organizer_midtrans_settings.*doesn't exist/i.test(err?.message || '');
}

async function getMidtransConfig(req, res) {
  const { clientKey, isProduction } = getConfig();
  return success(res, 200, 'Konfigurasi Midtrans', {
    client_key: clientKey,
    is_production: isProduction,
  });
}

async function createTransaction(req, res) {
  let conn = null;
  try {
    const orderId = Number.parseInt(req.body?.order_id, 10);
    if (!Number.isFinite(orderId)) {
      return fail(res, 400, 'order_id wajib diisi');
    }

    const [orderRows] = await pool.query(
      `SELECT o.*, e.title AS event_title, e.event_date, e.organizer_id,
              u.name AS buyer_name, u.email AS buyer_email, u.phone AS buyer_phone
       FROM orders o
       JOIN events e ON e.id = o.event_id
       JOIN users u ON u.id = o.user_id
       WHERE o.id = ?`,
      [orderId],
    );

    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orderRows[0];
    if (order.user_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak membayar pesanan ini');
    }

    if (order.status !== 'pending') {
      return fail(res, 400, `Pesanan berstatus '${order.status}', tidak bisa dibuatkan transaksi Midtrans baru`);
    }

    let organizerConfig;
    try {
      organizerConfig = await getOrganizerMidtransConfig(order.organizer_id);
    } catch (configErr) {
      if (isTableMissing(configErr)) {
        return fail(res, 503, 'Tabel pengaturan Midtrans organizer belum ada. Jalankan "npm run migrate:organizer-midtrans" di folder backend.');
      }
      throw configErr;
    }

    if (!organizerConfig) {
      return fail(res, 400, 'Organizer belum mengatur pembayaran Midtrans untuk event ini. Silakan hubungi organizer.');
    }

    const [existingRows] = await pool.query(
      `SELECT * FROM midtrans_transactions
       WHERE order_id = ? AND transaction_status IN ('pending', 'capture')
       ORDER BY id DESC LIMIT 1`,
      [order.id],
    );

    if (existingRows.length > 0) {
      const existing = existingRows[0];
      const stillValid = !existing.expires_at || new Date(existing.expires_at).getTime() > Date.now();
      if (existing.snap_token && stillValid) {
        return success(res, 200, 'Transaksi Midtrans masih aktif', {
          order_id: order.id,
          midtrans_order_id: existing.midtrans_order_id,
          snap_token: existing.snap_token,
          redirect_url: existing.snap_redirect_url,
          gross_amount: Number(existing.gross_amount),
          transaction_status: existing.transaction_status,
          client_key: organizerConfig.clientKey,
          is_production: organizerConfig.isProduction,
        });
      }
    }

    const [items] = await pool.query(
      `SELECT oi.*, tc.name AS ticket_category_name
       FROM order_items oi
       JOIN ticket_categories tc ON tc.id = oi.ticket_category_id
       WHERE oi.order_id = ?`,
      [order.id],
    );

    if (items.length === 0) return fail(res, 400, 'Pesanan tidak memiliki item tiket');

    const itemDetails = items.map((item) => ({
      id: `TICKET-${item.id}`,
      price: Math.round(Number(item.price)),
      quantity: Number(item.quantity),
      name: String(item.ticket_category_name).slice(0, 50),
    }));

    if (Number(order.admin_fee) > 0) {
      itemDetails.push({
        id: 'ADMIN-FEE',
        price: Math.round(Number(order.admin_fee)),
        quantity: 1,
        name: 'Biaya Layanan',
      });
    }
    if (Number(order.tax_amount) > 0) {
      itemDetails.push({
        id: 'TAX',
        price: Math.round(Number(order.tax_amount)),
        quantity: 1,
        name: 'Pajak',
      });
    }

    const grossAmount = Math.round(Number(order.total_amount));
    if (!Number.isFinite(grossAmount) || grossAmount <= 0) {
      return fail(res, 400, 'Total pembayaran pesanan tidak valid');
    }

    const itemsTotal = itemDetails.reduce((sum, item) => sum + item.price * item.quantity, 0);
    if (itemsTotal !== grossAmount) {
      const diff = grossAmount - itemsTotal;
      if (diff < 0) {
        return fail(res, 400, 'Rincian item tiket melebihi total pesanan. Periksa data order_items.');
      }
      itemDetails.push({
        id: 'ADJUSTMENT',
        price: diff,
        quantity: 1,
        name: 'Penyesuaian',
      });
    }

    const uniqueSuffix = Date.now().toString(36).toUpperCase();
    const midtransOrderId = `${order.order_code}-${uniqueSuffix}`.slice(0, 64);

    const { expiryHours, clientUrl } = organizerConfig;

    const snap = createSnap(organizerConfig);
    let snapResponse;
    try {
      snapResponse = await snap.createTransaction({
        transaction_details: {
          order_id: midtransOrderId,
          gross_amount: grossAmount,
        },
        item_details: itemDetails,
        customer_details: {
          first_name: String(order.buyer_name || 'Pembeli').slice(0, 50),
          email: order.buyer_email || undefined,
          phone: order.buyer_phone || undefined,
        },
        expiry: {
          unit: 'hours',
          duration: expiryHours,
        },
        callbacks: {
          finish: `${clientUrl}/user/orders/${order.id}?payment=finish`,
        },
        custom_field1: `order_id:${order.id}`,
        custom_field2: `user_id:${order.user_id}`,
      });
    } catch (midtransErr) {
      console.error('[midtrans] createTransaction gagal:', midtransErr?.ApiResponse || midtransErr.message);

      const midtransStatus = Number(midtransErr?.httpStatusCode || midtransErr?.ApiResponse?.status_code);
      if (midtransStatus === 401 || midtransStatus === 403) {
        const { serverKey, isProduction } = organizerConfig;
        const maskedKey = serverKey
          ? `${serverKey.slice(0, 14)}...${serverKey.slice(-4)} (panjang ${serverKey.length})`
          : '(kosong)';
        console.error(
          `[midtrans] Server Key organizer ditolak (${midtransStatus}). organizer_id=${order.organizer_id}, `
            + `mode=${isProduction ? 'production' : 'sandbox'}, key=${maskedKey}. `
            + (midtransStatus === 403
              ? 'Key valid tetapi izin Snap Checkout (Write) belum ada. Generate ulang Server Key dengan izin lengkap di dashboard Midtrans organizer.'
              : 'Pastikan organizer mengisi Server Key hasil "Generate server key", bukan Signature Secret Key.'),
        );
      }

      return fail(res, 502, `Gagal membuat transaksi Midtrans: ${getErrorMessage(midtransErr)}`);
    }

    conn = await pool.getConnection();
    await conn.beginTransaction();

    const expiresAt = new Date(Date.now() + expiryHours * 60 * 60 * 1000);
    const [insertResult] = await conn.query(
      `INSERT INTO midtrans_transactions
        (order_id, user_id, midtrans_order_id, snap_token, snap_redirect_url, gross_amount,
         transaction_status, raw_response, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        order.id,
        req.user.id,
        midtransOrderId,
        snapResponse.token || null,
        snapResponse.redirect_url || null,
        grossAmount,
        'pending',
        JSON.stringify(snapResponse),
        expiresAt,
      ],
    );

    await conn.commit();

    return success(res, 201, 'Transaksi Midtrans berhasil dibuat', {
      transaction_id: insertResult.insertId,
      order_id: order.id,
      midtrans_order_id: midtransOrderId,
      snap_token: snapResponse.token,
      redirect_url: snapResponse.redirect_url,
      gross_amount: grossAmount,
      expires_at: expiresAt,
      client_key: organizerConfig.clientKey,
      is_production: organizerConfig.isProduction,
    });
  } catch (err) {
    if (conn) {
      try {
        await conn.rollback();
      } catch (_) {
      }
    }
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan "npm run migrate:midtrans" di folder backend.');
    }
    console.error('[midtrans] create transaction error:', err);
    return fail(res, err.code === 'MIDTRANS_NOT_CONFIGURED' ? 503 : 500, getErrorMessage(err));
  } finally {
    if (conn) conn.release();
  }
}

async function getTransactionStatus(req, res) {
  try {
    const orderId = Number.parseInt(req.params.orderId, 10);
    if (!Number.isFinite(orderId)) return fail(res, 400, 'orderId tidak valid');

    const [orderRows] = await pool.query('SELECT id, user_id, order_code, status, total_amount FROM orders WHERE id = ?', [orderId]);
    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orderRows[0];
    if (order.user_id !== req.user.id) return fail(res, 403, 'Anda tidak berhak melihat status pembayaran pesanan ini');

    let [trxRows] = await pool.query(
      'SELECT * FROM midtrans_transactions WHERE order_id = ? ORDER BY id DESC LIMIT 1',
      [order.id],
    );

    if (trxRows.length === 0) {
      return success(res, 200, 'Belum ada transaksi Midtrans untuk pesanan ini', {
        order_id: order.id,
        order_status: order.status,
        transaction: null,
      });
    }

    let trx = trxRows[0];
    let syncError = null;

    if (order.status !== 'paid') {
      const [pendingRows] = await pool.query(
        `SELECT midtrans_order_id FROM midtrans_transactions
         WHERE order_id = ? AND transaction_status IN ('pending', 'capture')
         ORDER BY id DESC LIMIT 5`,
        [order.id],
      );

      for (const pendingRow of pendingRows) {
        try {
          await fetchAndApplyMidtransStatus(pendingRow.midtrans_order_id);
        } catch (err) {
          syncError = getErrorMessage(err);
          console.warn('[midtrans] sinkronisasi status gagal:', syncError);
        }
      }

      if (pendingRows.length > 0) {
        const [freshOrderRows] = await pool.query('SELECT status FROM orders WHERE id = ?', [order.id]);
        order.status = freshOrderRows[0]?.status || order.status;
        [trxRows] = await pool.query(
          'SELECT * FROM midtrans_transactions WHERE order_id = ? ORDER BY id DESC LIMIT 1',
          [order.id],
        );
        trx = trxRows[0] || trx;
      }
    }

    return success(res, 200, 'Status pembayaran Midtrans', {
      order_id: order.id,
      order_code: order.order_code,
      order_status: order.status,
      total_amount: Number(order.total_amount),
      sync_error: syncError,
      transaction: {
        id: trx.id,
        midtrans_order_id: trx.midtrans_order_id,
        transaction_id: trx.transaction_id,
        gross_amount: Number(trx.gross_amount),
        payment_type: trx.payment_type,
        transaction_status: trx.transaction_status,
        fraud_status: trx.fraud_status,
        status_code: trx.status_code,
        snap_redirect_url: trx.snap_redirect_url,
        created_at: trx.created_at,
        paid_at: trx.paid_at,
        expires_at: trx.expires_at,
      },
    });
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan migrasi Midtrans.');
    }
    console.error('[midtrans] cek status error:', err);
    return fail(res, 500, getErrorMessage(err));
  }
}

async function cancelPendingTransaction(req, res) {
  try {
    const orderId = Number.parseInt(req.params.orderId, 10);
    if (!Number.isFinite(orderId)) return fail(res, 400, 'orderId tidak valid');

    const [orderRows] = await pool.query(
      'SELECT id, user_id, status FROM orders WHERE id = ?',
      [orderId],
    );
    if (orderRows.length === 0) return fail(res, 404, 'Pesanan tidak ditemukan');

    const order = orderRows[0];
    if (order.user_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak membatalkan pembayaran pesanan ini');
    }
    if (order.status !== 'pending') {
      return fail(res, 400, `Pesanan berstatus '${order.status}', tidak ada pembayaran tertunda yang bisa dibatalkan`);
    }

    const [pendingRows] = await pool.query(
      `SELECT midtrans_order_id FROM midtrans_transactions
       WHERE order_id = ? AND transaction_status IN ('pending', 'capture')`,
      [orderId],
    );

    if (pendingRows.length === 0) {
      return success(res, 200, 'Tidak ada transaksi Midtrans yang menunggu pembayaran', {
        expired: [],
        failed: [],
      });
    }

    const result = await expirePendingTransactions(orderId);

    if (result.expired.length === 0) {
      const detail = String(
        result.failed?.[0]?.message || 'Midtrans menolak permintaan pembatalan',
      ).replace(/\.+$/, '');
      return fail(
        res,
        502,
        `Gagal membatalkan transaksi tertunda: ${detail}. Pastikan Server Key organizer punya izin "Expire transaction = Write".`,
      );
    }

    return success(res, 200, 'Transaksi tertunda berhasil dibatalkan. Silakan pilih metode pembayaran lagi.', {
      expired: result.expired,
      failed: result.failed || [],
    });
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan migrasi Midtrans.');
    }
    console.error('[midtrans] batalkan transaksi pending error:', err);
    return fail(res, 500, getErrorMessage(err));
  }
}

async function handleNotification(req, res) {
  try {
    const payload = req.body || {};
    const { order_id, status_code, gross_amount, signature_key } = payload;

    if (!order_id || !status_code || !gross_amount || !signature_key) {
      return fail(res, 400, 'Notifikasi Midtrans tidak lengkap');
    }

    let organizerConfig = null;
    try {
      organizerConfig = await getOrganizerMidtransConfigByMidtransOrderId(order_id);
    } catch (configErr) {
      if (!isTableMissing(configErr)) throw configErr;
    }

    const signatureConfig = organizerConfig || getConfig();
    if (!verifyNotificationSignature(payload, signatureConfig)) {
      console.warn('[midtrans] signature webhook TIDAK VALID untuk order:', order_id);
      return fail(res, 403, 'Signature Key notifikasi Midtrans tidak valid');
    }

    const result = await applyMidtransStatus(payload);

    if (result.ignored) {
      console.warn('[midtrans] notifikasi untuk transaksi tidak dikenal:', order_id);
      return success(res, 200, 'Notifikasi diabaikan (transaksi tidak dikenal)', result);
    }

    return success(res, 200, 'Notifikasi Midtrans berhasil diproses', result);
  } catch (err) {
    if (err.code === 'AMOUNT_MISMATCH') {
      console.error('[midtrans] nominal tidak cocok:', err.message);
      return fail(res, 400, err.message);
    }
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan migrasi Midtrans.');
    }
    console.error('[midtrans] webhook error:', err);
    return fail(res, 500, 'Gagal memproses notifikasi Midtrans', err.message);
  }
}

async function getMyTransactions(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT mt.id, mt.order_id, mt.midtrans_order_id, mt.transaction_id,
              mt.gross_amount, mt.payment_type, mt.transaction_status, mt.fraud_status,
              mt.status_code, mt.created_at, mt.paid_at, mt.expires_at,
              o.order_code, o.status AS order_status, e.title AS event_title
       FROM midtrans_transactions mt
       JOIN orders o ON o.id = mt.order_id
       JOIN events e ON e.id = o.event_id
       WHERE mt.user_id = ?
       ORDER BY mt.created_at DESC`,
      [req.user.id],
    );
    return success(res, 200, 'Riwayat transaksi Midtrans', rows);
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan migrasi Midtrans.');
    }
    return fail(res, 500, 'Gagal mengambil riwayat transaksi Midtrans', err.message);
  }
}

async function getOrganizerTransactions(req, res) {
  try {
    const { status } = req.query;

    let query = `
      SELECT mt.id, mt.order_id, mt.midtrans_order_id, mt.transaction_id,
             mt.gross_amount, mt.payment_type, mt.transaction_status, mt.fraud_status,
             mt.status_code, mt.created_at, mt.paid_at, mt.expires_at,
             o.order_code, o.status AS order_status, o.admin_fee,
             u.name AS buyer_name, u.email AS buyer_email,
             e.title AS event_title, e.organizer_id
      FROM midtrans_transactions mt
      JOIN orders o ON o.id = mt.order_id
      JOIN users u ON u.id = mt.user_id
      JOIN events e ON e.id = o.event_id
      WHERE 1=1
    `;
    const params = [];

    if (req.user.role === 'organizer') {
      query += ' AND e.organizer_id = ?';
      params.push(req.user.id);
    }

    if (status) {
      query += ' AND mt.transaction_status = ?';
      params.push(status);
    }

    query += ' ORDER BY mt.created_at DESC';

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Daftar transaksi Midtrans organizer', rows);
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel midtrans_transactions belum ada. Jalankan migrasi Midtrans.');
    }
    console.error('[midtrans] daftar transaksi organizer error:', err);
    return fail(res, 500, 'Gagal mengambil transaksi Midtrans organizer', err.message);
  }
}

async function getOrganizerConfig(req, res) {
  try {
    const summary = await getOrganizerMidtransSummary(req.user.id);
    return success(res, 200, 'Konfigurasi Midtrans organizer', summary);
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel pengaturan Midtrans organizer belum ada. Jalankan "npm run migrate:organizer-midtrans" di folder backend.');
    }
    console.error('[midtrans] ambil konfigurasi organizer error:', err);
    return fail(res, 500, 'Gagal mengambil konfigurasi Midtrans organizer', err.message);
  }
}

async function saveOrganizerConfig(req, res) {
  try {
    const summary = await saveOrganizerMidtransConfig(req.user.id, req.body || {});
    return success(res, 200, 'Konfigurasi Midtrans berhasil disimpan', summary);
  } catch (err) {
    if (err.code === 'INVALID_CONFIG') {
      return fail(res, 400, err.message);
    }
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel pengaturan Midtrans organizer belum ada. Jalankan "npm run migrate:organizer-midtrans" di folder backend.');
    }
    console.error('[midtrans] simpan konfigurasi organizer error:', err);
    return fail(res, 500, 'Gagal menyimpan konfigurasi Midtrans organizer', err.message);
  }
}

async function probeSnapAccess(serverKey, isProduction) {
  const baseUrl = isProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  const auth = Buffer.from(`${serverKey}:`).toString('base64');
  try {
    const response = await fetch(`${baseUrl}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: `Basic ${auth}`,
      },
      body: '{}',
    });
    let body = '';
    try {
      body = (await response.text()).slice(0, 200);
    } catch (_) {
    }
    return {
      status: response.status,
      environment: isProduction ? 'production' : 'sandbox',
      body,
    };
  } catch (err) {
    return {
      status: null,
      environment: isProduction ? 'production' : 'sandbox',
      error: err.message,
    };
  }
}

function isSnapAccessible(result) {
  return result.status !== null
    && (result.status < 400 || result.status === 400 || result.status === 422);
}

async function checkOrganizerConfig(req, res) {
  try {
    const config = await getOrganizerMidtransConfig(req.user.id);
    if (!config) {
      return fail(res, 400, 'Konfigurasi Midtrans organizer belum lengkap. Simpan Client Key dan Server Key terlebih dahulu.');
    }

    const configured = await probeSnapAccess(config.serverKey, config.isProduction);
    let diagnosis = 'invalid_key';
    let message = 'Server Key ditolak Midtrans. Pastikan key diambil dari "Generate server key" (bukan Signature Secret Key) dan disalin utuh tanpa spasi.';
    let ok = false;

    if (isSnapAccessible(configured)) {
      ok = true;
      diagnosis = 'ok';
      message = `Server Key diterima Midtrans pada mode ${configured.environment.toUpperCase()}. Snap siap menerima pembayaran.`;
    } else if (configured.status === 403) {
      diagnosis = 'permission_missing';
      message = 'Server Key valid, tetapi Midtrans menolak akses Snap (403 Access denied). Buka dashboard Midtrans > Settings > Access Keys > Payment, lalu pastikan Server Key punya izin "Snap Checkout = Write", "Core API = Read", dan "Expire transaction = Write". Jika key lama tidak bisa diubah izinnya, hapus lalu Generate server key baru dan simpan ulang di halaman ini. Pastikan juga produk Snap aktif untuk merchant tersebut.';
    } else {
      const other = await probeSnapAccess(config.serverKey, !config.isProduction);
      if (isSnapAccessible(other)) {
        diagnosis = 'wrong_environment';
        message = `Server Key ini hanya berlaku di environment ${other.environment.toUpperCase()}, sedangkan mode organizer diset ${configured.environment.toUpperCase()}. Samakan mode dengan dashboard Midtrans asal key.`;
      } else if (configured.status === null) {
        diagnosis = 'connection_error';
        message = `Tidak bisa menghubungi Midtrans (${configured.error || 'jaringan gagal'}). Periksa koneksi internet server lalu coba lagi.`;
      }
    }

    return success(res, 200, 'Hasil tes koneksi Midtrans', {
      ok,
      diagnosis,
      message,
      environment: configured.environment,
      is_production: config.isProduction,
      http_status: configured.status,
    });
  } catch (err) {
    if (isTableMissing(err)) {
      return fail(res, 503, 'Tabel pengaturan Midtrans organizer belum ada. Jalankan "npm run migrate:organizer-midtrans" di folder backend.');
    }
    console.error('[midtrans] tes koneksi organizer error:', err);
    return fail(res, 500, 'Gagal menguji koneksi Midtrans organizer', err.message);
  }
}

module.exports = {
  getMidtransConfig,
  createTransaction,
  getTransactionStatus,
  cancelPendingTransaction,
  handleNotification,
  getMyTransactions,
  getOrganizerTransactions,
  getOrganizerConfig,
  saveOrganizerConfig,
  checkOrganizerConfig,
};