// utils/response.js
// Format response JSON yang konsisten di seluruh API

function success(res, statusCode = 200, message = 'Berhasil', data = null) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

function fail(res, statusCode = 400, message = 'Terjadi kesalahan', errors = null) {
  return res.status(statusCode).json({
    success: false,
    message,
    errors,
  });
}

module.exports = { success, fail };
