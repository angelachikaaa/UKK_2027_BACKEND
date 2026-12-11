// services/organizerMidtransService.js
// Menyimpan & mengambil kredensial Midtrans milik masing-masing organizer.
// Server Key tidak pernah dikirim ke frontend.

const pool = require('../config/db');
const { normalizeConfig } = require('../utils/midtrans');

function normalizeRow(row) {
  if (!row || !row.server_key) return null;
  return normalizeConfig({
    serverKey: row.server_key,
    clientKey: row.client_key,
    signatureKey: row.signature_key || row.server_key,
    isProduction: row.is_production,
  });
}

async function getRawOrganizerConfig(organizerId) {
  const [rows] = await pool.query(
    'SELECT * FROM organizer_midtrans_settings WHERE organizer_id = ? LIMIT 1',
    [organizerId],
  );
  return rows[0] || null;
}

async function getOrganizerMidtransConfig(organizerId) {
  if (!organizerId) return null;
  const row = await getRawOrganizerConfig(organizerId);
  if (!row || !row.is_active) return null;
  return normalizeRow(row);
}

async function getOrganizerMidtransConfigByOrderId(orderId) {
  const [rows] = await pool.query(
    `SELECT oms.*
     FROM orders o
     JOIN events e ON e.id = o.event_id
     LEFT JOIN organizer_midtrans_settings oms
       ON oms.organizer_id = e.organizer_id AND oms.is_active = 1
     WHERE o.id = ?
     LIMIT 1`,
    [orderId],
  );
  const row = rows[0];
  return normalizeRow(row);
}

async function getOrganizerMidtransConfigByMidtransOrderId(midtransOrderId) {
  const [rows] = await pool.query(
    `SELECT oms.*
     FROM midtrans_transactions mt
     JOIN orders o ON o.id = mt.order_id
     JOIN events e ON e.id = o.event_id
     LEFT JOIN organizer_midtrans_settings oms
       ON oms.organizer_id = e.organizer_id AND oms.is_active = 1
     WHERE mt.midtrans_order_id = ?
     LIMIT 1`,
    [midtransOrderId],
  );
  const row = rows[0];
  return normalizeRow(row);
}

async function getOrganizerMidtransSummary(organizerId) {
  const row = await getRawOrganizerConfig(organizerId);
  if (!row) {
    return {
      configured: false,
      client_key: '',
      server_key_masked: '',
      has_server_key: false,
      has_signature_key: false,
      is_production: false,
      updated_at: null,
    };
  }

  const serverKey = String(row.server_key || '');
  return {
    configured: Boolean(serverKey && row.client_key),
    client_key: row.client_key || '',
    server_key_masked: serverKey ? `${serverKey.slice(0, 10)}...${serverKey.slice(-4)}` : '',
    has_server_key: Boolean(serverKey),
    has_signature_key: Boolean(row.signature_key),
    is_production: Boolean(row.is_production),
    updated_at: row.updated_at,
  };
}

async function saveOrganizerMidtransConfig(organizerId, data = {}) {
  const existing = await getRawOrganizerConfig(organizerId);

  const clientKey = String(data.client_key ?? existing?.client_key ?? '').trim();
  let serverKey = String(data.server_key ?? '').trim();
  let signatureKey = String(data.signature_key ?? '').trim();

  // Field rahasia yang dikirim kosong berarti "jangan ubah nilai lama".
  if (!serverKey && existing) serverKey = String(existing.server_key || '').trim();
  if (!signatureKey && existing) signatureKey = String(existing.signature_key || '').trim();

  if (!clientKey) {
    const err = new Error('Client Key Midtrans wajib diisi');
    err.code = 'INVALID_CONFIG';
    throw err;
  }

  if (!serverKey) {
    const err = new Error('Server Key Midtrans wajib diisi');
    err.code = 'INVALID_CONFIG';
    throw err;
  }

  const isProduction = data.is_production === true
    || data.is_production === 1
    || ['true', '1', 'yes'].includes(String(data.is_production ?? '').toLowerCase());

  if (existing) {
    await pool.query(
      `UPDATE organizer_midtrans_settings
       SET client_key = ?, server_key = ?, signature_key = ?, is_production = ?, is_active = 1
       WHERE organizer_id = ?`,
      [clientKey, serverKey, signatureKey || null, isProduction ? 1 : 0, organizerId],
    );
  } else {
    await pool.query(
      `INSERT INTO organizer_midtrans_settings
        (organizer_id, client_key, server_key, signature_key, is_production, is_active)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [organizerId, clientKey, serverKey, signatureKey || null, isProduction ? 1 : 0],
    );
  }

  return getOrganizerMidtransSummary(organizerId);
}

module.exports = {
  getOrganizerMidtransConfig,
  getOrganizerMidtransConfigByOrderId,
  getOrganizerMidtransConfigByMidtransOrderId,
  getOrganizerMidtransSummary,
  saveOrganizerMidtransConfig,
};
