const express = require('express');
const router = express.Router();

const { register, registerOrganizer, login, me } = require('../controllers/authController');

const verifyToken = require('../middleware/auth');

router.post('/register', register);
router.post('/register-organizer', registerOrganizer);
router.post('/login', login);
router.get('/me', verifyToken, me);

module.exports = router;
