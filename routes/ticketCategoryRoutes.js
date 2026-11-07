// routes/ticketCategoryRoutes.js
// Nested di bawah /api/events/:eventId/ticket-categories (lihat routes/index.js)
// serta standalone /api/ticket-categories/:id untuk update & delete

const express = require('express');
const router = express.Router({ mergeParams: true });
const { getTicketCategories, createTicketCategory, updateTicketCategory, deleteTicketCategory } = require('../controllers/ticketCategoryController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

// Nested routes: /api/events/:eventId/ticket-categories
router.get('/', getTicketCategories);
router.post('/', verifyToken, authorize('organizer', 'admin'), createTicketCategory);

// Standalone routes: /api/ticket-categories/:id
router.put('/:id', verifyToken, authorize('organizer', 'admin'), updateTicketCategory);
router.delete('/:id', verifyToken, authorize('organizer', 'admin'), deleteTicketCategory);

module.exports = router;
