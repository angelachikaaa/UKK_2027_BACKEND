const express = require('express');
const router = express.Router({ mergeParams: true });
const { getTicketCategories, createTicketCategory, updateTicketCategory, deleteTicketCategory } = require('../controllers/ticketCategoryController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/', getTicketCategories);
router.post('/', verifyToken, authorize('organizer', 'admin'), createTicketCategory);

router.put('/:id', verifyToken, authorize('organizer', 'admin'), updateTicketCategory);
router.delete('/:id', verifyToken, authorize('organizer', 'admin'), deleteTicketCategory);

module.exports = router;
