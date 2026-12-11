const pool = require('../config/db');
const { success, fail } = require('../utils/response');
const { uploadToSupabase, deleteFromSupabase } = require('../utils/supabaseUpload');

function slugify(text) {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

async function attachRelations(event) {
  const [artists] = await pool.query(
    `SELECT a.id, a.name, a.photo_url FROM artists a
     JOIN event_artists ea ON ea.artist_id = a.id WHERE ea.event_id = ?`,
    [event.id],
  );
  const [images] = await pool.query('SELECT id, image_url, caption FROM event_images WHERE event_id = ?', [event.id]);
  const [trailer] = await pool.query('SELECT id, trailer_url, thumbnail_url FROM event_trailers WHERE event_id = ? ORDER BY created_at DESC LIMIT 1', [event.id]);
  const [ticketCategories] = await pool.query('SELECT id, name, description, price, quota, sold, sales_start, sales_end FROM ticket_categories WHERE event_id = ?', [event.id]);

  return {
    ...event,
    artists,
    images,
    trailer: trailer[0] || null,
    ticket_categories: ticketCategories,
  };
}

async function getAllEvents(req, res) {
  try {
    const { category_id, city, search, sales_status } = req.query;

    let query = `
      SELECT e.*, c.name AS category_name, v.name AS venue_name, v.city, 
             COALESCE(op.company_name, u.name) AS organizer_name,
             GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS artists,
             MIN(tc.price) AS min_price
      FROM events e
      JOIN categories c ON c.id = e.category_id
      JOIN venues v ON v.id = e.venue_id
      JOIN users u ON u.id = e.organizer_id
      LEFT JOIN organizer_profiles op ON op.user_id = u.id
      LEFT JOIN event_artists ea ON ea.event_id = e.id
      LEFT JOIN artists a ON a.id = ea.artist_id
      LEFT JOIN ticket_categories tc ON tc.event_id = e.id
      WHERE e.approval_status = 'approved'
    `;
    const params = [];

    if (category_id) {
      query += ' AND e.category_id = ?';
      params.push(category_id);
    }
    if (city) {
      query += ' AND v.city LIKE ?';
      params.push(`%${city}%`);
    }
    if (search) {
      query += ' AND (e.title LIKE ? OR a.name LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }
    if (sales_status) {
      query += ' AND e.sales_status = ?';
      params.push(sales_status);
    }

    query += ' GROUP BY e.id ORDER BY e.event_date ASC';

    const [rows] = await pool.query(query, params);
    return success(res, 200, 'Daftar event', rows);
  } catch (err) {
    console.error('GET ALL EVENTS ERROR:', err);
    return fail(res, 500, 'Gagal mengambil data event', err.message);
  }
}

async function getMyEvents(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT e.*, c.name AS category_name, v.name AS venue_name,
              GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS artist_names
       FROM events e
       JOIN categories c ON c.id = e.category_id
       JOIN venues v ON v.id = e.venue_id
       LEFT JOIN event_artists ea ON ea.event_id = e.id
       LEFT JOIN artists a ON a.id = ea.artist_id
       WHERE e.organizer_id = ?
       GROUP BY e.id
       ORDER BY e.created_at DESC`,
      [req.user.id],
    );
    return success(res, 200, 'Event milik Anda', rows);
  } catch (err) {
    console.error('GET MY EVENTS ERROR:', err);
    return fail(res, 500, 'Gagal mengambil event', err.message);
  }
}

async function getAllEventsAdmin(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT e.*, c.name AS category_name, v.name AS venue_name, 
              COALESCE(op.company_name, u.name) AS organizer_name,
              GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS artist_names
       FROM events e
       JOIN categories c ON c.id = e.category_id
       JOIN venues v ON v.id = e.venue_id
       JOIN users u ON u.id = e.organizer_id
       LEFT JOIN organizer_profiles op ON op.user_id = u.id
       LEFT JOIN event_artists ea ON ea.event_id = e.id
       LEFT JOIN artists a ON a.id = ea.artist_id
       GROUP BY e.id
       ORDER BY e.created_at DESC`,
    );
    return success(res, 200, 'Semua event', rows);
  } catch (err) {
    console.error('GET ALL EVENTS ADMIN ERROR:', err);
    return fail(res, 500, 'Gagal mengambil event', err.message);
  }
}

async function getEventById(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT e.*, c.name AS category_name, v.name AS venue_name, v.address, v.city, v.map_url,
              u.name AS user_name, 
              op.company_name,
              COALESCE(op.company_name, u.name) AS organizer_name
       FROM events e
       JOIN categories c ON c.id = e.category_id
       JOIN venues v ON v.id = e.venue_id
       JOIN users u ON u.id = e.organizer_id
       LEFT JOIN organizer_profiles op ON op.user_id = u.id
       WHERE e.id = ?`,
      [req.params.id],
    );
    if (rows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = await attachRelations(rows[0]);
    return success(res, 200, 'Detail event', event);
  } catch (err) {
    console.error('GET EVENT BY ID ERROR:', err);
    return fail(res, 500, 'Gagal mengambil detail event', err.message);
  }
}

async function createEvent(req, res) {
  try {
    const { title, description, category_id, venue_id, event_date, start_time, end_time, artists } = req.body;

    if (!title || !category_id || !venue_id || !event_date) {
      return fail(res, 400, 'Judul, kategori, venue, dan tanggal event wajib diisi');
    }

    let poster_url = null;
    if (req.file) {
      try {
        poster_url = await uploadToSupabase(req.file, 'events/posters');
      } catch (uploadErr) {
        console.error('WARNING: Gagal upload poster ke Supabase:', uploadErr);
      }
    }

    const slug = `${slugify(title)}-${Date.now()}`;
    const approvalStatus = req.user.role === 'admin' ? 'approved' : 'pending';

    const [result] = await pool.query(
      `INSERT INTO events
        (organizer_id, category_id, venue_id, title, slug, description, poster_url, event_date, start_time, end_time, approval_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.user.id, category_id, venue_id, title, slug, description || null, poster_url, event_date, start_time || null, end_time || null, approvalStatus],
    );

    const eventId = result.insertId;

    if (artists) {
      try {
        const artistNames = JSON.parse(artists);
        for (const name of artistNames) {
          if (!name.trim()) continue;

          const [existing] = await pool.query('SELECT id FROM artists WHERE name = ?', [name.trim()]);
          let artistId;

          if (existing.length > 0) {
            artistId = existing[0].id;
          } else {
            const [artistResult] = await pool.query('INSERT INTO artists (name) VALUES (?)', [name.trim()]);
            artistId = artistResult.insertId;
          }

          await pool.query('INSERT IGNORE INTO event_artists (event_id, artist_id) VALUES (?, ?)', [eventId, artistId]);
        }
      } catch (err) {
        console.error('WARNING: Gagal simpan artis:', err.message);
      }
    }

    const [rows] = await pool.query('SELECT * FROM events WHERE id = ?', [eventId]);
    const event = await attachRelations(rows[0]);
    return success(res, 201, 'Event berhasil dibuat', event);
  } catch (err) {
    console.error('CREATE EVENT FATAL ERROR:', err);
    return fail(res, 500, `Gagal membuat event: ${err.message}`, err.message);
  }
}

async function updateEvent(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = existingRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak mengubah event ini');
    }

    const { title, description, category_id, venue_id, event_date, start_time, end_time, artists } = req.body;

    let poster_url = event.poster_url;
    if (req.file) {
      try {
        poster_url = await uploadToSupabase(req.file, 'events/posters');
        if (event.poster_url) await deleteFromSupabase(event.poster_url);
      } catch (uploadErr) {
        console.error('WARNING: Gagal update poster ke Supabase:', uploadErr);
      }
    }

    await pool.query(
      `UPDATE events SET title=?, description=?, category_id=?, venue_id=?, poster_url=?,
        event_date=?, start_time=?, end_time=? WHERE id=?`,
      [
        title || event.title,
        description !== undefined ? description : event.description,
        category_id || event.category_id,
        venue_id || event.venue_id,
        poster_url,
        event_date || event.event_date,
        start_time !== undefined ? start_time : event.start_time,
        end_time !== undefined ? end_time : event.end_time,
        id,
      ],
    );

    if (artists) {
      try {
        const artistNames = JSON.parse(artists);

        await pool.query('DELETE FROM event_artists WHERE event_id = ?', [id]);

        for (const name of artistNames) {
          if (!name.trim()) continue;

          const [existing] = await pool.query('SELECT id FROM artists WHERE name = ?', [name.trim()]);
          let artistId;

          if (existing.length > 0) {
            artistId = existing[0].id;
          } else {
            const [artistResult] = await pool.query('INSERT INTO artists (name) VALUES (?)', [name.trim()]);
            artistId = artistResult.insertId;
          }

          await pool.query('INSERT IGNORE INTO event_artists (event_id, artist_id) VALUES (?, ?)', [id, artistId]);
        }
      } catch (err) {
        console.error('WARNING: Gagal update artis:', err.message);
      }
    }

    const [rows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    const updated = await attachRelations(rows[0]);
    return success(res, 200, 'Event berhasil diperbarui', updated);
  } catch (err) {
    console.error('UPDATE EVENT ERROR:', err);
    return fail(res, 500, `Gagal memperbarui event: ${err.message}`, err.message);
  }
}

async function deleteEvent(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = existingRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak menghapus event ini');
    }

    await pool.query('DELETE FROM events WHERE id = ?', [id]);
    if (event.poster_url) {
      try {
        await deleteFromSupabase(event.poster_url);
      } catch (deleteErr) {
        console.error('WARNING: Gagal hapus poster dari Supabase:', deleteErr);
      }
    }

    return success(res, 200, 'Event berhasil dihapus');
  } catch (err) {
    console.error('DELETE EVENT ERROR:', err);
    return fail(res, 500, 'Gagal menghapus event', err.message);
  }
}

async function approveEvent(req, res) {
  try {
    const { id } = req.params;
    const { approval_status } = req.body;

    if (!['approved', 'rejected'].includes(approval_status)) {
      return fail(res, 400, "approval_status harus 'approved' atau 'rejected'");
    }

    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    await pool.query('UPDATE events SET approval_status = ? WHERE id = ?', [approval_status, id]);
    await pool.query('INSERT INTO audit_logs (user_id, action, target_table, target_id, description) VALUES (?, ?, ?, ?, ?)', [req.user.id, 'APPROVE_EVENT', 'events', id, `Event di-set ke status ${approval_status}`]);

    return success(res, 200, `Event berhasil di-${approval_status}`);
  } catch (err) {
    console.error('APPROVE EVENT ERROR:', err);
    return fail(res, 500, 'Gagal memproses persetujuan event', err.message);
  }
}

async function updateSalesStatus(req, res) {
  try {
    const { id } = req.params;
    const { sales_status } = req.body;

    if (!['draft', 'open', 'closed'].includes(sales_status)) {
      return fail(res, 400, "sales_status harus 'draft', 'open', atau 'closed'");
    }

    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = existingRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak mengubah status penjualan event ini');
    }

    await pool.query('UPDATE events SET sales_status = ? WHERE id = ?', [sales_status, id]);
    await pool.query('INSERT INTO audit_logs (user_id, action, target_table, target_id, description) VALUES (?, ?, ?, ?, ?)', [req.user.id, 'UPDATE_SALES_STATUS', 'events', id, `Status penjualan diubah menjadi ${sales_status}`]);

    return success(res, 200, `Penjualan tiket berhasil di-set ke '${sales_status}'`);
  } catch (err) {
    console.error('UPDATE SALES STATUS ERROR:', err);
    return fail(res, 500, 'Gagal mengubah status penjualan', err.message);
  }
}

async function addEventImages(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = existingRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak menambah galeri event ini');
    }

    if (!req.files || req.files.length === 0) {
      return fail(res, 400, 'Minimal upload 1 gambar');
    }

    const inserted = [];
    for (const file of req.files) {
      const url = await uploadToSupabase(file, 'events/gallery');
      const [result] = await pool.query('INSERT INTO event_images (event_id, image_url) VALUES (?, ?)', [id, url]);
      inserted.push({ id: result.insertId, image_url: url });
    }

    return success(res, 201, 'Gambar berhasil ditambahkan ke galeri event', inserted);
  } catch (err) {
    console.error('ADD EVENT IMAGES ERROR:', err);
    return fail(res, 500, 'Gagal menambahkan gambar event', err.message);
  }
}

async function deleteEventImage(req, res) {
  try {
    const { eventId, imageId } = req.params;
    const [rows] = await pool.query('SELECT * FROM event_images WHERE id = ? AND event_id = ?', [imageId, eventId]);
    if (rows.length === 0) return fail(res, 404, 'Gambar tidak ditemukan');

    await pool.query('DELETE FROM event_images WHERE id = ?', [imageId]);
    await deleteFromSupabase(rows[0].image_url);

    return success(res, 200, 'Gambar berhasil dihapus');
  } catch (err) {
    console.error('DELETE EVENT IMAGE ERROR:', err);
    return fail(res, 500, 'Gagal menghapus gambar', err.message);
  }
}

async function addEventTrailer(req, res) {
  try {
    const { id } = req.params;
    const [existingRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (existingRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = existingRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak menambah trailer event ini');
    }

    if (!req.file) return fail(res, 400, 'File trailer wajib diupload');

    const trailer_url = await uploadToSupabase(req.file, 'events/trailers');

    const [result] = await pool.query('INSERT INTO event_trailers (event_id, trailer_url) VALUES (?, ?)', [id, trailer_url]);

    return success(res, 201, 'Trailer berhasil ditambahkan', { id: result.insertId, trailer_url });
  } catch (err) {
    console.error('ADD EVENT TRAILER ERROR:', err);
    return fail(res, 500, 'Gagal menambahkan trailer', err.message);
  }
}

module.exports = {
  getAllEvents,
  getMyEvents,
  getAllEventsAdmin,
  getEventById,
  createEvent,
  updateEvent,
  deleteEvent,
  approveEvent,
  updateSalesStatus,
  addEventImages,
  deleteEventImage,
  addEventTrailer,
};
