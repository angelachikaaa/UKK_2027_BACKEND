// scripts/checkMidtransKey.js
// Cek apakah MIDTRANS_SERVER_KEY di backend/.env masih diterima Midtrans,
// dan apakah key tersebut milik environment Sandbox atau Production.
// Jalankan: npm run check:midtrans
// Script ini TIDAK membuat transaksi dan TIDAK mengubah database.

const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env'), quiet: true });

const serverKey = String(process.env.MIDTRANS_SERVER_KEY || '').trim();
const signatureKey = String(process.env.MIDTRANS_SIGNATURE_KEY || '').trim();
const clientKey = String(process.env.MIDTRANS_CLIENT_KEY || '').trim();
const isProduction = String(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';
const clientUrl = String(process.env.CLIENT_URL || 'http://localhost:3000').replace(/\/+$/, '');

const ENDPOINTS = {
  sandbox: 'https://api.sandbox.midtrans.com',
  production: 'https://api.midtrans.com',
};
const DASHBOARD = {
  sandbox: 'https://dashboard.sandbox.midtrans.com',
  production: 'https://dashboard.midtrans.com',
};

const configuredEnv = isProduction ? 'production' : 'sandbox';
const otherEnv = isProduction ? 'sandbox' : 'production';

function mask(key) {
  if (!key) return '(kosong)';
  if (key.length <= 8) return `${key.slice(0, 2)}***${key.slice(-2)}`;
  return `${key.slice(0, 14)}...${key.slice(-4)} (panjang ${key.length})`;
}

function line() {
  console.log('-'.repeat(68));
}

function detectServerKeyFormat(key) {
  if (!key) return 'kosong';
  if (key.startsWith('SB-Mid-server-')) return 'Sandbox format lama (SB-Mid-server-...)';
  if (key.startsWith('Mid-server-')) return 'Format baru / Production (Mid-server-...)';
  return 'Tidak dikenali';
}

function detectClientKeyFormat(key) {
  if (!key) return 'kosong';
  if (key.startsWith('SB-Mid-client-')) return 'Sandbox format lama (SB-Mid-client-...)';
  if (key.startsWith('Mid-client-')) return 'Format baru / Production (Mid-client-...)';
  return 'Tidak dikenali';
}

function checkSuspicious() {
  const issues = [];

  // Karakter yang tidak pernah ada di key Midtrans asli.
  // Catatan: karakter seperti . dan ~ ternyata BISA muncul di key Midtrans asli.
  const suspicious = /[`'",\s]/;

  if (serverKey && suspicious.test(serverKey)) {
    issues.push(
      'Server Key mengandung tanda kutip, koma, atau spasi. Copy ulang dari dashboard.',
    );
  }
  if (clientKey && suspicious.test(clientKey)) {
    issues.push(
      'Client Key mengandung tanda kutip, koma, atau spasi. Copy ulang dari dashboard.',
    );
  }

  if (serverKey && clientKey) {
    const serverCore = serverKey.replace(/^(SB-Mid-server-|Mid-server-)/, '');
    const clientCore = clientKey.replace(/^(SB-Mid-client-|Mid-client-)/, '');
    const looksLikeClient = serverCore === clientCore;
    if (looksLikeClient) {
      issues.push('Server Key dan Client Key isinya sama. Berarti salah satu field tertukar.');
    }
  }

  return issues;
}

async function probe(baseUrl) {
  const auth = Buffer.from(`${serverKey}:`).toString('base64');
  try {
    const response = await fetch(`${baseUrl}/v2/check-server-key/status`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Basic ${auth}`,
      },
    });
    const bodyText = await response.text();
    return {
      status: response.status,
      body: bodyText ? bodyText.slice(0, 200) : '(kosong)',
    };
  } catch (err) {
    return { status: null, body: err.message };
  }
}

// Midtrans membalas 401 kalau key ditolak. Selain 401, autentikasi sudah lolos
// (404 = key valid tapi transaksi dummy tidak ada, 403 = valid tapi permission kurang).
function isKeyAccepted(result) {
  if (result.status === null) return false;
  if (result.status === 401) return false;
  if (result.status >= 500) return false;
  return true;
}

async function main() {
  line();
  console.log('CEK KONFIGURASI MIDTRANS');
  line();
  console.log(`Mode di .env    : ${configuredEnv.toUpperCase()}`);
  console.log(`Server Key      : ${mask(serverKey)}`);
  console.log(`  format        : ${detectServerKeyFormat(serverKey)}`);
  console.log(`Signature Key   : ${mask(signatureKey)} ${signatureKey ? '(untuk webhook)' : '(kosong -> pakai Server Key)'}`);
  console.log(`Client Key      : ${mask(clientKey)}`);
  console.log(`  format        : ${detectClientKeyFormat(clientKey)}`);
  console.log(`Webhook URL     : ${clientUrl}/api/payments/midtrans/notification`);
  line();

  const issues = checkSuspicious();
  if (issues.length) {
    console.log('PERINGATAN FORMAT:');
    issues.forEach((msg) => console.log(`  - ${msg}`));
    line();
  }

  if (!serverKey) {
    console.log('HASIL: GAGAL - MIDTRANS_SERVER_KEY masih kosong.');
    console.log('');
    console.log('Sejak 28 Oktober 2026, key di kartu "Signature Secret Key" BUKAN Server Key API.');
    console.log('Server Key harus dibuat sendiri dan hanya tampil sekali:');
    console.log(`  1. Buka ${DASHBOARD[configuredEnv]} > Settings > Access Keys > tab Payment.`);
    console.log('  2. Di bagian "Server Keys", klik "Generate server key".');
    console.log('  3. Isi Key name (bebas), lalu atur permission:');
    console.log('       - Snap Checkout      : Write  (untuk membuat transaksi Snap)');
    console.log('       - Core API           : Read   (untuk cek status transaksi)');
    console.log('       - Expire transaction : Write  (untuk menggugurkan transaksi pending)');
    console.log('  4. Klik Generate, lalu COPY key-nya saat pop-up muncul (tidak bisa dilihat lagi).');
    console.log('  5. Tempel ke backend/.env sebagai MIDTRANS_SERVER_KEY, lalu restart backend.');
    console.log('  6. Jalankan lagi: npm run check:midtrans');
    process.exitCode = 1;
    return;
  }

  const configuredResult = await probe(ENDPOINTS[configuredEnv]);
  const otherResult = await probe(ENDPOINTS[otherEnv]);

  console.log('HASIL TES KE MIDTRANS');
  console.log(
    `  ${configuredEnv.padEnd(10)} (${ENDPOINTS[configuredEnv]}) -> `
      + `HTTP ${configuredResult.status ?? 'ERROR'} ${configuredResult.body}`,
  );
  console.log(
    `  ${otherEnv.padEnd(10)} (${ENDPOINTS[otherEnv]}) -> `
      + `HTTP ${otherResult.status ?? 'ERROR'} ${otherResult.body}`,
  );
  line();

  if (isKeyAccepted(configuredResult)) {
    console.log(`HASIL: OK - Server Key diterima Midtrans di environment ${configuredEnv.toUpperCase()}.`);
    if (configuredResult.status === 403) {
      console.log('Catatan: 403 artinya key valid tapi permission Core API belum "Read".');
      console.log('Tambahkan permission tersebut di detail Server Key bila perlu.');
    }
    if (clientKey) {
      console.log('Client Key harus pasangannya (dari dashboard yang sama).');
    }
    process.exitCode = 0;
    return;
  }

  if (isKeyAccepted(otherResult)) {
    console.log(`HASIL: KEY VALID, TAPI ENVIRONMENT SALAH.`);
    console.log(
      `Server Key ini diterima di ${otherEnv.toUpperCase()}, sedangkan MIDTRANS_IS_PRODUCTION `
        + `di .env bernilai ${isProduction}.`,
    );
    console.log('Perbaikan:');
    console.log(`  1. Ambil Server Key + Client Key dari dashboard ${otherEnv.toUpperCase()}:`);
    console.log(`     ${DASHBOARD[otherEnv]} > Settings > Access Keys`);
    console.log('  2. Samakan semua nilai berikut:');
    console.log(`     MIDTRANS_IS_PRODUCTION=${otherEnv === 'production' ? 'true' : 'false'}`);
    console.log(`     NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION=${otherEnv === 'production' ? 'true' : 'false'}`);
    console.log('  3. Restart backend & frontend.');
    process.exitCode = 1;
    return;
  }

  console.log('HASIL: GAGAL - Server Key DITOLAK Midtrans (401 Unauthorized) di sandbox MAUPUN production.');
  console.log('');
  console.log('Kemungkinan besar yang dipakai adalah Signature Secret Key, bukan Server Key API.');
  console.log('Sejak 28 Oktober 2026 kedua key itu dipisah oleh Midtrans:');
  console.log('  - Server Key           -> untuk auth API (Snap/Core API). Hanya tampil sekali saat dibuat.');
  console.log('  - Signature Secret Key -> hanya untuk verifikasi signature webhook.');
  console.log('');
  console.log('Yang perlu dilakukan:');
  console.log(`  1. Buka ${DASHBOARD[configuredEnv]} > Settings > Access Keys > tab Payment.`);
  console.log('  2. Di bagian "Server Keys", klik "Generate server key".');
  console.log('  3. Permission: Snap Checkout = Write, Core API = Read, Expire transaction = Write.');
  console.log('  4. Copy key dari pop-up (hanya muncul sekali), tempel ke MIDTRANS_SERVER_KEY.');
  console.log('  5. Pastikan MIDTRANS_SIGNATURE_KEY tetap berisi Signature Secret Key.');
  console.log('  6. Restart backend, lalu jalankan lagi: npm run check:midtrans');
  process.exitCode = 1;
}

main();
