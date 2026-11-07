// controllers/authController.js

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { success, fail } = require('../utils/response');
require('dotenv').config();

function generateToken(user) {
  return jwt.sign({ id: user.id, role: user.role, email: user.email, name: user.name }, process.env.JWT_SECRET, { expiresIn: process.env.JWT_EXPIRES_IN || '7d' });
}

// POST /api/auth/register
// Registrasi sebagai 'user' biasa (pembeli tiket)
async function register(req, res) {
  try {
    const { name, email, password, phone } = req.body;

    if (!name || !email || !password) {
      return fail(res, 400, 'Nama, email, dan password wajib diisi');
    }

    const [existing] = await pool.query('SELECT id FROM users WHERE email = ?', [email]);
    if (existing.length > 0) {
      return fail(res, 409, 'Email sudah terdaftar');
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const [result] = await pool.query('INSERT INTO users (name, email, password, phone, role, status) VALUES (?, ?, ?, ?, ?, ?)', [name, email, hashedPassword, phone || null, 'user', 'active']);

    const [rows] = await pool.query('SELECT id, name, email, phone, role, status, created_at FROM users WHERE id = ?', [result.insertId]);

    const token = generateToken(rows[0]);
    return success(res, 201, 'Registrasi berhasil', { user: rows[0], token });
  } catch (err) {
    return fail(res, 500, 'Gagal registrasi', err.message);
  }
}


// POST /api/auth/register-organizer
// Registrasi organizer dengan status pending

async function registerOrganizer(req, res) {
  let conn;
  let transactionStarted = false;

  try {
    const {
      name,
      email,
      password,
      phone,
      company_name,
      company_description
    } = req.body;

    // Validasi input
    if (!name || !email || !password || !company_name) {
      return fail(
        res,
        400,
        'Nama, email, password, dan nama perusahaan wajib diisi'
      );
    }

    // Ambil koneksi database
    conn = await pool.getConnection();

    // Periksa email
    const [existing] = await conn.query(
      'SELECT id FROM users WHERE email = ?',
      [email]
    );

    if (existing.length > 0) {
      return fail(res, 409, 'Email sudah terdaftar');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Mulai transaksi
    await conn.beginTransaction();
    transactionStarted = true;

    // Simpan user sebagai organizer
    const [userResult] = await conn.query(
      `INSERT INTO users
      (name, email, password, phone, role, status)
      VALUES (?, ?, ?, ?, ?, ?)`,
      [
        name,
        email,
        hashedPassword,
        phone || null,
        'organizer',
        'pending'
      ]
    );

    // Simpan profil perusahaan
    await conn.query(
      `INSERT INTO organizer_profiles
      (user_id, company_name, company_description)
      VALUES (?, ?, ?)`,
      [
        userResult.insertId,
        company_name,
        company_description || null
      ]
    );

    // Simpan transaksi
    await conn.commit();
    transactionStarted = false;

    return success(
      res,
      201,
      'Registrasi organizer berhasil. Akun Anda menunggu verifikasi admin sebelum bisa membuat event.',
      {
        id: userResult.insertId,
        role: 'organizer',
        status: 'pending'
      }
    );

  } catch (err) {
    if (conn && transactionStarted) {
      try {
        await conn.rollback();
      } catch (rollbackError) {
        console.error('Rollback error:', rollbackError);
      }
    }

    console.error('REGISTER ORGANIZER ERROR:', err);

    return fail(
      res,
      500,
      'Gagal registrasi organizer',
      err.message
    );

  } finally {
    if (conn) {
      conn.release();
    }
  }
}

// POST /api/auth/login
// Login untuk semua role: user, organizer, admin
async function login(req, res) {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return fail(res, 400, 'Email dan password wajib diisi');
    }

    const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
    if (rows.length === 0) {
      return fail(res, 401, 'Email atau password salah');
    }

    const user = rows[0];

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return fail(res, 401, 'Email atau password salah');
    }

    if (user.status === 'suspended') {
      return fail(res, 403, 'Akun Anda telah dinonaktifkan, hubungi admin');
    }

    if (user.role === 'organizer' && user.status === 'pending') {
      return fail(res, 403, 'Akun organizer Anda masih menunggu verifikasi admin');
    }

    const token = generateToken(user);
    delete user.password;

    return success(res, 200, 'Login berhasil', { user, token });
  } catch (err) {
    return fail(res, 500, 'Gagal login', err.message);
  }
}

// GET /api/auth/me
async function me(req, res) {
  try {
    const [rows] = await pool.query('SELECT id, name, email, phone, role, status, avatar_url, created_at FROM users WHERE id = ?', [req.user.id]);
    if (rows.length === 0) return fail(res, 404, 'User tidak ditemukan');
    return success(res, 200, 'Data profil', rows[0]);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil profil', err.message);
  }
}

module.exports = { register, registerOrganizer, login, me };
