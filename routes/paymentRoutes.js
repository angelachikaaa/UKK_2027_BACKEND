// routes/paymentRoutes.js

const express = require('express');
const router = express.Router();
const { getPaymentMethods, getPayments, verifyPayment } = require('../controllers/paymentController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

router.get('/methods', getPaymentMethods);

// bukti pembayaran diunggah lewat: POST /api/orders/:orderId/payments (lihat routes/orderRoutes.js)
router.get('/', verifyToken, authorize('admin'), getPayments); // daftar pembayaran menunggu verifikasi
router.patch('/:id/verify', verifyToken, authorize('admin'), verifyPayment); // verifikasi pembayaran

module.exports = router;
