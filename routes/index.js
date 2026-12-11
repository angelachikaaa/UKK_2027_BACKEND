// routes/index.js
const express = require('express');
const router = express.Router();

// Import Middleware
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

// Import Controllers
const { getPendingOrganizers, verifyOrganizer, getUsers } = require('../controllers/adminController');

// Import Routes
const authRoutes = require('./authRoutes');
const categoryRoutes = require('./categoryRoutes');
const dashboardRoutes = require('./dashboardRoutes');
const eventRoutes = require('./eventRoutes');
const favoriteRoutes = require('./favoriteRoutes');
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
router.use('/favorites', favoriteRoutes);
router.use('/notifications', notificationRoutes);
router.use('/orders', orderRoutes);
router.use('/payments', paymentRoutes);
router.use('/tickets', ticketRoutes);
router.use('/venues', venueRoutes);

router.use('/events/:eventId/ticket-categories', ticketCategoryRoutes);
router.use('/ticket-categories', ticketCategoryRoutes);
router.get('/admin/organizers/pending', verifyToken, getPendingOrganizers);
router.patch('/admin/organizers/:id/verify', verifyToken, verifyOrganizer);
router.get('/admin/users', verifyToken, authorize('admin'), getUsers);

module.exports = router;
