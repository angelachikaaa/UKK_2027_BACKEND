// controllers/dashboardController.js
// Dashboard jumlah tiket terjual + kuota tiket per kategori (admin & organizer)

const pool = require('../config/db');
const { success, fail } = require('../utils/response');

// GET /api/dashboard/summary  (admin: semua data, organizer: hanya event miliknya)
async function getSummary(req, res) {
  try {
    const isAdmin = req.user.role === 'admin';
    const organizerFilter = isAdmin ? '' : 'WHERE e.organizer_id = ?';
    const params = isAdmin ? [] : [req.user.id];

    const [[eventCount]] = await pool.query(`SELECT COUNT(*) AS total_events FROM events e ${organizerFilter}`, params);

    const [[ticketStats]] = await pool.query(
      `SELECT COALESCE(SUM(tc.sold), 0) AS total_tickets_sold, COALESCE(SUM(tc.quota), 0) AS total_quota
       FROM ticket_categories tc
       JOIN events e ON e.id = tc.event_id
       ${organizerFilter}`,
      params,
    );

    const [[revenueStats]] = await pool.query(
      `SELECT COALESCE(SUM(o.total_amount), 0) AS total_revenue
       FROM orders o
       JOIN events e ON e.id = o.event_id
       ${organizerFilter}${organizerFilter ? ' AND' : 'WHERE'} o.status = 'paid'`,
      params,
    );

    const [[orderStats]] = await pool.query(
      `SELECT
         SUM(CASE WHEN o.status = 'waiting_verification' THEN 1 ELSE 0 END) AS pending_verification,
         SUM(CASE WHEN o.status = 'paid' THEN 1 ELSE 0 END) AS paid_orders,
         COUNT(*) AS total_orders
       FROM orders o
       JOIN events e ON e.id = o.event_id
       ${organizerFilter}`,
      params,
    );

    const [salesPerCategory] = await pool.query(
      `SELECT c.name AS category_name, COUNT(e.id) AS total_events
       FROM events e JOIN categories c ON c.id = e.category_id
       ${organizerFilter}
       GROUP BY c.name`,
      params,
    );

    return success(res, 200, 'Ringkasan dashboard', {
      total_events: eventCount.total_events,
      total_tickets_sold: Number(ticketStats.total_tickets_sold),
      total_quota: Number(ticketStats.total_quota),
      total_revenue: Number(revenueStats.total_revenue),
      pending_verification: Number(orderStats.pending_verification) || 0,
      paid_orders: Number(orderStats.paid_orders) || 0,
      total_orders: orderStats.total_orders,
      events_per_category: salesPerCategory,
    });
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil ringkasan dashboard', err.message);
  }
}

// GET /api/dashboard/events/:id  (detail kuota vs terjual per kategori tiket untuk 1 event)
async function getEventDashboard(req, res) {
  try {
    const { id } = req.params;

    const [eventRows] = await pool.query('SELECT * FROM events WHERE id = ?', [id]);
    if (eventRows.length === 0) return fail(res, 404, 'Event tidak ditemukan');

    const event = eventRows[0];
    if (req.user.role !== 'admin' && event.organizer_id !== req.user.id) {
      return fail(res, 403, 'Anda tidak berhak melihat dashboard event ini');
    }

    const [categories] = await pool.query(
      `SELECT id, name, price, quota, sold, (quota - sold) AS remaining,
              ROUND(sold / NULLIF(quota, 0) * 100, 2) AS percentage_sold
       FROM ticket_categories WHERE event_id = ?`,
      [id],
    );

    const totalQuota = categories.reduce((sum, c) => sum + c.quota, 0);
    const totalSold = categories.reduce((sum, c) => sum + c.sold, 0);
    const totalRevenue = categories.reduce((sum, c) => sum + c.sold * Number(c.price), 0);

    return success(res, 200, 'Dashboard event', {
      event_id: event.id,
      title: event.title,
      sales_status: event.sales_status,
      total_quota: totalQuota,
      total_sold: totalSold,
      total_revenue: totalRevenue,
      categories,
    });
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil dashboard event', err.message);
  }
}

// GET /api/dashboard/chart-data  (data grafik penjualan 6 bulan terakhir)
async function getChartData(req, res) {
  try {
    const isAdmin = req.user.role === 'admin';
    const organizerFilter = isAdmin ? '' : 'WHERE e.organizer_id = ?';
    const params = isAdmin ? [] : [req.user.id];

    // Query ambil data per bulan dari orders yang udah PAID
    const [chartData] = await pool.query(
      `SELECT 
        DATE_FORMAT(o.created_at, '%b') AS name,
        DATE_FORMAT(o.created_at, '%Y-%m') AS month_year,
        COALESCE(SUM(o.total_amount), 0) AS pendapatan,
        COUNT(o.id) AS pesanan
       FROM orders o
       JOIN events e ON e.id = o.event_id
       ${organizerFilter ? organizerFilter + ' AND' : 'WHERE'} o.status = 'paid'
       GROUP BY month_year, name
       ORDER BY month_year ASC
       LIMIT 6`,
      params,
    );

    // Query ambil total tiket terjual per bulan (dari tabel tickets)
    const [ticketData] = await pool.query(
      `SELECT 
        DATE_FORMAT(o.created_at, '%Y-%m') AS month_year,
        COUNT(t.id) AS tiket
       FROM tickets t
       JOIN order_items oi ON oi.id = t.order_item_id
       JOIN orders o ON o.id = oi.order_id
       JOIN events e ON e.id = o.event_id
       ${organizerFilter ? organizerFilter + ' AND' : 'WHERE'} o.status = 'paid'
       GROUP BY month_year`,
      params,
    );

    // Gabungin datanya
    const combinedData = chartData.map((item) => {
      const ticket = ticketData.find((t) => t.month_year === item.month_year);
      return {
        name: item.name,
        pendapatan: Number(item.pendapatan),
        pesanan: Number(item.pesanan),
        tiket: ticket ? Number(ticket.tiket) : 0,
      };
    });

    return success(res, 200, 'Data grafik', combinedData);
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil data grafik', err.message);
  }
}

module.exports = { getSummary, getEventDashboard, getChartData };
