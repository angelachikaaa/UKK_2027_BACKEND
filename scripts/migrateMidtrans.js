// scripts/migrateMidtrans.js
// Menjalankan migrasi tabel midtrans_transactions.
// Pemakaian (dari folder backend): npm run migrate:midtrans

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function main() {
  const sqlPath = path.join(__dirname, '..', 'database', 'midtrans_migration.sql');
  if (!fs.existsSync(sqlPath)) {
    throw new Error(`File migrasi tidak ditemukan: ${sqlPath}`);
  }

  const sql = fs.readFileSync(sqlPath, 'utf8');

  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    multipleStatements: true,
  });

  try {
    console.log(`Menjalankan migrasi Midtrans pada database "${process.env.DB_NAME}"...`);
    await conn.query(sql);
    console.log('✅ Migrasi berhasil. Tabel midtrans_transactions siap digunakan.');
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('❌ Migrasi gagal:', err.message);
  process.exit(1);
});
