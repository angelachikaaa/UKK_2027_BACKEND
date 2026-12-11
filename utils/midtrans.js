// utils/midtrans.js
// Konfigurasi & helper Midtrans. Server Key HANYA dipakai di backend.

const crypto = require('crypto');
const midtransClient = require('midtrans-client');

/**
 * Normalisasi konfigurasi Midtrans agar bisa dipakai untuk:
 * - akun platform (dari .env), dan
 * - akun Midtrans milik masing-masing organizer (dari database).
 */
function normalizeConfig(input = {}) {
  const serverKey = String(input.serverKey || '').trim();
  return {
    serverKey,
    clientKey: String(input.clientKey || '').trim(),
    // Sejak 28 Oktober 2026 Midtrans memisahkan Server Key (auth API) dan
    // Signature Secret Key (verifikasi signature webhook). Kalau Signature
    // Secret Key belum diisi, pakai Server Key agar akun lama tetap jalan.
    signatureKey: String(input.signatureKey || '').trim() || serverKey,
    isProduction: input.isProduction === true
      || input.isProduction === 1
      || ['true', '1', 'yes'].includes(String(input.isProduction ?? '').toLowerCase()),
    expiryHours: Number(input.expiryHours) || Number(process.env.MIDTRANS_EXPIRY_HOURS) || 24,
    clientUrl: String(input.clientUrl || process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, ''),
  };
}

// Konfigurasi akun Midtrans platform (dipakai sebagai fallback / legacy).
function getConfig() {
  return normalizeConfig({
    serverKey: process.env.MIDTRANS_SERVER_KEY,
    clientKey: process.env.MIDTRANS_CLIENT_KEY,
    signatureKey: process.env.MIDTRANS_SIGNATURE_KEY,
    isProduction: process.env.MIDTRANS_IS_PRODUCTION,
  });
}

function isConfigured(config = getConfig()) {
  return Boolean(normalizeConfig(config).serverKey);
}

function assertConfigured(config = getConfig()) {
  if (!isConfigured(config)) {
    const err = new Error('Midtrans belum dikonfigurasi. Isi Client Key, Server Key, dan Signature Key terlebih dahulu.');
    err.code = 'MIDTRANS_NOT_CONFIGURED';
    throw err;
  }
}

function createSnap(config = getConfig()) {
  assertConfigured(config);
  const normalized = normalizeConfig(config);
  return new midtransClient.Snap({
    isProduction: normalized.isProduction,
    serverKey: normalized.serverKey,
    clientKey: normalized.clientKey,
  });
}

function createCoreApi(config = getConfig()) {
  assertConfigured(config);
  const normalized = normalizeConfig(config);
  return new midtransClient.CoreApi({
    isProduction: normalized.isProduction,
    serverKey: normalized.serverKey,
    clientKey: normalized.clientKey,
  });
}

/**
 * Verifikasi signature_key notifikasi Midtrans.
 * Rumus resmi: SHA512(order_id + status_code + gross_amount + signature_key).
 *
 * `configOrKey` bisa berupa objek konfigurasi organizer atau string key.
 */
function verifyNotificationSignature(payload, configOrKey = getConfig()) {
  const { order_id, status_code, gross_amount, signature_key } = payload || {};
  if (!order_id || !status_code || !gross_amount || !signature_key) return false;

  const signatureKey = typeof configOrKey === 'string'
    ? String(configOrKey).trim()
    : normalizeConfig(configOrKey).signatureKey;

  if (!signatureKey) return false;

  const expected = crypto
    .createHash('sha512')
    .update(`${order_id}${status_code}${gross_amount}${signatureKey}`)
    .digest('hex');

  const expectedBuffer = Buffer.from(expected, 'utf8');
  const receivedBuffer = Buffer.from(String(signature_key).toLowerCase(), 'utf8');

  if (expectedBuffer.length !== receivedBuffer.length) return false;
  return crypto.timingSafeEqual(expectedBuffer, receivedBuffer);
}

function amountEquals(a, b) {
  const numA = Number(a);
  const numB = Number(b);
  if (!Number.isFinite(numA) || !Number.isFinite(numB)) return false;
  // Midtrans mengirim gross_amount dengan 2 desimal, sedangkan DB bisa integer.
  return Math.round(numA) === Math.round(numB);
}

module.exports = {
  getConfig,
  normalizeConfig,
  isConfigured,
  assertConfigured,
  createSnap,
  createCoreApi,
  verifyNotificationSignature,
  amountEquals,
};
