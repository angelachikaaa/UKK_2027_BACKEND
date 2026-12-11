// routes/favoriteRoutes.js
const express = require('express');
const router = express.Router();
const { getMyFavorites, addFavorite, removeFavorite } = require('../controllers/favoriteController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/', verifyToken, authorize('user'), getMyFavorites);
router.post('/:eventId', verifyToken, authorize('user'), addFavorite);
router.delete('/:eventId', verifyToken, authorize('user'), removeFavorite);

module.exports = router;
