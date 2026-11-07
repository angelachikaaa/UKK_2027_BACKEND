// routes/eventRoutes.js

const express = require('express');
const router = express.Router();
const { getAllEvents, getMyEvents, getAllEventsAdmin, getEventById, createEvent, updateEvent, deleteEvent, approveEvent, updateSalesStatus, addEventImages, deleteEventImage, addEventTrailer } = require('../controllers/eventController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');
const upload = require('../middleware/upload');

// Publik
router.get('/', getAllEvents);

// Khusus (harus di atas '/:id' agar tidak ketangkep sebagai id)
router.get('/mine', verifyToken, authorize('organizer', 'admin'), getMyEvents);
router.get('/admin', verifyToken, authorize('admin'), getAllEventsAdmin);

router.get('/:id', getEventById);

router.post('/', verifyToken, authorize('organizer', 'admin'), upload.single('poster'), createEvent);
router.put('/:id', verifyToken, authorize('organizer', 'admin'), upload.single('poster'), updateEvent);
router.delete('/:id', verifyToken, authorize('organizer', 'admin'), deleteEvent);

router.patch('/:id/approve', verifyToken, authorize('admin'), approveEvent);
router.patch('/:id/sales-status', verifyToken, authorize('organizer', 'admin'), updateSalesStatus);

router.post('/:id/images', verifyToken, authorize('organizer', 'admin'), upload.array('images', 10), addEventImages);
router.delete('/:eventId/images/:imageId', verifyToken, authorize('organizer', 'admin'), deleteEventImage);

router.post('/:id/trailer', verifyToken, authorize('organizer', 'admin'), upload.single('trailer'), addEventTrailer);

module.exports = router;
