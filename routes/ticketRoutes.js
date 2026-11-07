// routes/ticketRoutes.js

const express = require('express');
const router = express.Router();
const { getMyTickets, getTicketsByEvent, validateTicket } = require('../controllers/ticketController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/mine', verifyToken, authorize('user'), getMyTickets);
router.get('/event/:eventId', verifyToken, authorize('organizer', 'admin'), getTicketsByEvent);
router.post('/validate', verifyToken, authorize('organizer', 'admin'), validateTicket);

module.exports = router;
