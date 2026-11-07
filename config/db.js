const mysql = require('mysql2/promise');
require('dotenv').config();

const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  dateStrings: true,
});

(async () => {
  try {
    const conn = await pool.getConnection();
    console.log('✅ Berhasil terkoneksi ke database MySQL:', process.env.DB_NAME);
    conn.release();
  } catch (err) {
    console.error('❌ Gagal konek ke database MySQL:', err.message);
  }
})();

module.exports = pool;
