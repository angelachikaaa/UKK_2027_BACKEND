// routes/orderRoutes.js

const express = require('express');
const router = express.Router();
const { createOrder, getMyOrders, getAllOrders, getOrderById, cancelOrder, deleteOrderHistory } = require('../controllers/orderController');
const { uploadPaymentProof } = require('../controllers/paymentController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');
const upload = require('../middleware/upload');

router.post('/', verifyToken, authorize('user'), createOrder);
router.get('/mine', verifyToken, authorize('user'), getMyOrders);
router.get('/', verifyToken, authorize('admin', 'organizer'), getAllOrders);
router.get('/:id', verifyToken, getOrderById);

// RUTE CANCEL
router.patch('/:id/cancel', verifyToken, authorize('user'), cancelOrder);
router.delete('/:id', verifyToken, authorize('user'), deleteOrderHistory);
router.post('/:orderId/payments', verifyToken, authorize('user'), upload.single('proof'), uploadPaymentProof);

module.exports = router;
