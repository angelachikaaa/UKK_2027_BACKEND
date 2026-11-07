// routes/artistRoutes.js

const express = require('express');
const router = express.Router();
const { getAllArtists, getArtistById, createArtist, updateArtist, deleteArtist } = require('../controllers/artistController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');
const upload = require('../middleware/upload');

router.get('/', getAllArtists);
router.get('/:id', getArtistById);
router.post('/', verifyToken, authorize('admin'), upload.single('photo'), createArtist);
router.put('/:id', verifyToken, authorize('admin'), upload.single('photo'), updateArtist);
router.delete('/:id', verifyToken, authorize('admin'), deleteArtist);

module.exports = router;
