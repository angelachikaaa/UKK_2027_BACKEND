const express = require('express');
const router = express.Router();
const { getAllVenues, getVenueById, createVenue, updateVenue, deleteVenue } = require('../controllers/venueController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/', getAllVenues);
router.get('/:id', getVenueById);

router.post('/', verifyToken, authorize('admin', 'organizer'), createVenue);
router.put('/:id', verifyToken, authorize('admin', 'organizer'), updateVenue);
router.delete('/:id', verifyToken, authorize('admin', 'organizer'), deleteVenue);

module.exports = router;
