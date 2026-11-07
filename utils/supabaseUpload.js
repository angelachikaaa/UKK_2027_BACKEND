// utils/supabaseUpload.js
// Helper untuk upload & delete file di Supabase Storage
// Dipakai untuk: poster event, galeri gambar, trailer, foto artis, bukti bayar, avatar

const { v4: uuidv4 } = require('uuid');
const { supabase, SUPABASE_BUCKET } = require('../config/supabase');

/**
 * Upload file (dari multer memoryStorage: req.file / req.files)
 * @param {Object} file - object file dari multer (buffer, originalname, mimetype)
 * @param {String} folder - sub-folder di dalam bucket, contoh: 'events', 'artists', 'payments'
 * @returns {String} public URL file yang sudah diupload
 */
async function uploadToSupabase(file, folder = 'misc') {
  if (!file) return null;

  const ext = file.originalname.split('.').pop();
  const fileName = `${folder}/${uuidv4()}.${ext}`;

  const { error } = await supabase.storage.from(SUPABASE_BUCKET).upload(fileName, file.buffer, {
    contentType: file.mimetype,
    upsert: false,
  });

  if (error) {
    throw new Error(`Gagal upload ke Supabase: ${error.message}`);
  }

  const { data } = supabase.storage.from(SUPABASE_BUCKET).getPublicUrl(fileName);
  return data.publicUrl;
}

/**
 * Hapus file dari Supabase Storage berdasarkan public URL yang tersimpan di DB
 * @param {String} publicUrl
 */
async function deleteFromSupabase(publicUrl) {
  if (!publicUrl) return;

  try {
    const marker = `/object/public/${SUPABASE_BUCKET}/`;
    const idx = publicUrl.indexOf(marker);
    if (idx === -1) return;

    const path = publicUrl.substring(idx + marker.length);
    await supabase.storage.from(SUPABASE_BUCKET).remove([path]);
  } catch (err) {
    console.error('Gagal hapus file supabase:', err.message);
  }
}

module.exports = { uploadToSupabase, deleteFromSupabase };
