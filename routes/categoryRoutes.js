// routes/categoryRoutes.js

const express = require('express');
const router = express.Router();
const { getAllCategories, getCategoryById, createCategory, updateCategory, deleteCategory } = require('../controllers/categoryController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/', getAllCategories);
router.get('/:id', getCategoryById);
router.post('/', verifyToken, authorize('admin'), createCategory);
router.put('/:id', verifyToken, authorize('admin'), updateCategory);
router.delete('/:id', verifyToken, authorize('admin'), deleteCategory);

module.exports = router;
