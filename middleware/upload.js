// middleware/upload.js
// Multer dengan memoryStorage — file ditampung sebagai buffer lalu diteruskan ke Supabase
// (tidak disimpan ke disk lokal)

const multer = require('multer');

const storage = multer.memoryStorage();

const allowedImageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
const allowedVideoTypes = ['video/mp4', 'video/quicktime', 'video/webm'];

function fileFilter(req, file, cb) {
  if (allowedImageTypes.includes(file.mimetype) || allowedVideoTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Format file tidak didukung. Gunakan JPG/PNG/WEBP untuk gambar atau MP4/WEBM untuk video.'));
  }
}

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: 50 * 1024 * 1024 }, // maksimal 50MB (untuk trailer video)
});

module.exports = upload;
