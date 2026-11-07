// routes/dashboardRoutes.js

const express = require('express');
const router = express.Router();
const { getSummary, getEventDashboard, getChartData } = require('../controllers/dashboardController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/summary', verifyToken, authorize('admin', 'organizer'), getSummary);
router.get('/events/:id', verifyToken, authorize('admin', 'organizer'), getEventDashboard);
router.get('/chart-data', verifyToken, authorize('admin', 'organizer'), getChartData);

module.exports = router;
