// routes/index.js
const express = require('express');
const router = express.Router();

// Import Middleware
const verifyToken = require('../middleware/auth');

// Import Controllers
const { getPendingOrganizers, verifyOrganizer } = require('../controllers/adminController');

// Import Routes
const authRoutes = require('./authRoutes');
const categoryRoutes = require('./categoryRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const eventRoutes = require('./eventRoutes');
const notificationRoutes = require('./notificationRoutes');
const orderRoutes = require('./orderRoutes');
const paymentRoutes = require('./paymentRoutes');
const ticketRoutes = require('./ticketRoutes');
const venueRoutes = require('./venueRoutes');

// TAMBAHKAN IMPORT INI
const ticketCategoryRoutes = require('./ticketCategoryRoutes');

// Daftarkan Routes
router.use('/auth', authRoutes);
router.use('/categories', categoryRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/events', eventRoutes);
router.use('/notifications', notificationRoutes);
router.use('/orders', orderRoutes);
router.use('/payments', paymentRoutes);
router.use('/tickets', ticketRoutes);
router.use('/venues', venueRoutes);

// DAFTARKAN ROUTE TIKET DI SINI
// 1. Nested (buat nambah tiket ke event tertentu)
router.use('/events/:eventId/ticket-categories', ticketCategoryRoutes);
// 2. Standalone (buat edit/hapus tiket berdasarkan ID tiket)
router.use('/ticket-categories', ticketCategoryRoutes);

// Route Admin (yang kita bikin kemarin)
router.get('/admin/organizers/pending', verifyToken, getPendingOrganizers);
router.patch('/admin/organizers/:id/verify', verifyToken, verifyOrganizer);

module.exports = router;
