const pool = require('../config/db');
const { success, fail } = require('../utils/response');

function parseEventId(value) {
  const eventId = Number.parseInt(value, 10);
  return Number.isInteger(eventId) && eventId > 0 ? eventId : null;
}

async function getMyFavorites(req, res) {
  try {
    const [rows] = await pool.query(
      `SELECT e.*, c.name AS category_name, v.name AS venue_name, v.city,
              COALESCE(op.company_name, u.name) AS organizer_name,
              GROUP_CONCAT(DISTINCT a.name SEPARATOR ', ') AS artists,
              MIN(tc.price) AS min_price,
              f.created_at AS favorited_at
       FROM favorites f
       JOIN events e ON e.id = f.event_id
       JOIN categories c ON c.id = e.category_id
       JOIN venues v ON v.id = e.venue_id
       JOIN users u ON u.id = e.organizer_id
       LEFT JOIN organizer_profiles op ON op.user_id = u.id
       LEFT JOIN event_artists ea ON ea.event_id = e.id
       LEFT JOIN artists a ON a.id = ea.artist_id
       LEFT JOIN ticket_categories tc ON tc.event_id = e.id
       WHERE f.user_id = ?
       GROUP BY e.id, f.created_at
       ORDER BY f.created_at DESC`,
      [req.user.id],
    );

    return success(res, 200, 'Daftar event favorit', rows);
  } catch (err) {
    console.error('GET FAVORITES ERROR:', err);
    return fail(res, 500, 'Gagal mengambil daftar favorit', err.message);
  }
}

async function addFavorite(req, res) {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return fail(res, 400, 'ID event tidak valid');

  try {
    const [events] = await pool.query("SELECT id FROM events WHERE id = ? AND approval_status = 'approved'", [eventId]);
    if (events.length === 0) {
      return fail(res, 404, 'Event tidak ditemukan atau belum disetujui');
    }

    const [result] = await pool.query('INSERT IGNORE INTO favorites (user_id, event_id) VALUES (?, ?)', [req.user.id, eventId]);

    const created = result.affectedRows > 0;
    return success(res, created ? 201 : 200, created ? 'Event ditambahkan ke favorit' : 'Event sudah ada di favorit', { event_id: eventId, is_favorite: true });
  } catch (err) {
    console.error('ADD FAVORITE ERROR:', err);
    return fail(res, 500, 'Gagal menambahkan event ke favorit', err.message);
  }
}

async function removeFavorite(req, res) {
  const eventId = parseEventId(req.params.eventId);
  if (!eventId) return fail(res, 400, 'ID event tidak valid');

  try {
    const [result] = await pool.query('DELETE FROM favorites WHERE user_id = ? AND event_id = ?', [req.user.id, eventId]);

    return success(res, 200, 'Event dihapus dari favorit', {
      event_id: eventId,
      is_favorite: false,
      removed: result.affectedRows > 0,
    });
  } catch (err) {
    console.error('REMOVE FAVORITE ERROR:', err);
    return fail(res, 500, 'Gagal menghapus event dari favorit', err.message);
  }
}

module.exports = { getMyFavorites, addFavorite, removeFavorite };
