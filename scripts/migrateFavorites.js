// scripts/migrateFavorites.js
// Menjalankan migrasi tabel favorites (event favorit user).
// Pemakaian (dari folder backend): npm run migrate:favorites

require('dotenv').config();

const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

async function main() {
  const sqlPath = path.join(__dirname, '..', 'database', 'favorites_migration.sql');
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
    console.log(`Menjalankan migrasi favorites pada database "${process.env.DB_NAME}"...`);
    await conn.query(sql);
    console.log('✅ Migrasi berhasil. Tabel favorites siap digunakan.');
  } finally {
    await conn.end();
  }
}

main().catch((err) => {
  console.error('❌ Migrasi gagal:', err.message);
  process.exit(1);
});
