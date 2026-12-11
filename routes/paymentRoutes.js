// routes/paymentRoutes.js

const express = require('express');
const router = express.Router();
const { getPaymentMethods, getPayments, verifyPayment, getMyPaymentMethods, addPaymentMethod, deletePaymentMethod } = require('../controllers/paymentController');
const {
  getMidtransConfig,
  createTransaction,
  getTransactionStatus,
  cancelPendingTransaction,
  handleNotification,
  getMyTransactions,
  getOrganizerTransactions,
  getOrganizerConfig,
  saveOrganizerConfig,
  checkOrganizerConfig,
} = require('../controllers/midtransController');
const verifyToken = require('../middleware/auth');
const authorize = require('../middleware/role');

// 0. MIDTRANS PAYMENT GATEWAY
// Webhook harus PUBLIC (diverifikasi lewat Signature Key di controller)
router.post('/midtrans/notification', handleNotification);
router.get('/midtrans/config', getMidtransConfig);
router.post('/midtrans/create-transaction', verifyToken, authorize('user'), createTransaction);
router.get('/midtrans/status/:orderId', verifyToken, authorize('user'), getTransactionStatus);
router.post('/midtrans/cancel-pending/:orderId', verifyToken, authorize('user'), cancelPendingTransaction);
router.get('/midtrans/history', verifyToken, authorize('user'), getMyTransactions);
router.get('/midtrans/organizer/config', verifyToken, authorize('organizer'), getOrganizerConfig);
router.put('/midtrans/organizer/config', verifyToken, authorize('organizer'), saveOrganizerConfig);
router.post('/midtrans/organizer/config/check', verifyToken, authorize('organizer'), checkOrganizerConfig);
router.get('/midtrans/organizer', verifyToken, authorize('admin', 'organizer'), getOrganizerTransactions);

router.get('/methods/:orderId', getPaymentMethods);

router.get('/my-methods', verifyToken, authorize('organizer'), getMyPaymentMethods);
router.post('/my-methods', verifyToken, authorize('organizer'), addPaymentMethod);
router.delete('/my-methods/:id', verifyToken, authorize('organizer'), deletePaymentMethod);

router.get('/', verifyToken, authorize('admin', 'organizer'), getPayments);

router.patch('/:id/verify', verifyToken, authorize('admin', 'organizer'), verifyPayment);

module.exports = router;
