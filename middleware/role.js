// middleware/role.js
// Middleware pembatas akses berdasarkan role: user, organizer, admin
// Contoh pemakaian: router.post('/events', verifyToken, authorize('organizer', 'admin'), createEvent)

const { fail } = require('../utils/response');

function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return fail(res, 401, 'Belum login');
    }

    if (!allowedRoles.includes(req.user.role)) {
      return fail(res, 403, 'Anda tidak memiliki akses untuk melakukan aksi ini');
    }

    next();
  };
}

module.exports = authorize;
