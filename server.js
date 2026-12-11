// server.js
// Entry point aplikasi backend Website Penjualan Tiket Konser

const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
require('dotenv').config();

const routes = require('./routes');
const { fail } = require('./utils/response');

const app = express();

// ==== Middleware global ====
// KITA UBAH CORS-NYA BIAR BEBAS DARI MANA AJA (Termasuk HP)
app.use(
  cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }),
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan('dev'));

// ==== Health check ====
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'Concert Ticketing API is running 🎫',
    version: '1.0.0',
  });
});

// ==== API Routes ====
app.use('/api', routes);

// ==== 404 handler ====
app.use((req, res) => {
  return fail(res, 404, `Endpoint ${req.method} ${req.originalUrl} tidak ditemukan`);
});

// ==== Error handler global (termasuk error dari multer) ====
app.use((err, req, res, next) => {
  console.error(err.stack);

  if (err.name === 'MulterError' || err.message?.includes('Format file tidak didukung')) {
    return fail(res, 400, err.message);
  }

  return fail(res, 500, 'Terjadi kesalahan pada server', process.env.NODE_ENV === 'development' ? err.message : undefined);
});

const PORT = process.env.PORT || 5000;
// TAMBAHIN '0.0.0.0' BIAR BISA DIAKSES DARI HP
app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
});
