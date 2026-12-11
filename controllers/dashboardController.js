
const pool = require('../config/db');
const { success, fail } = require('../utils/response');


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

  
    const revenueQuery = isAdmin
      ? `SELECT COALESCE(SUM(o.total_amount), 0) AS total_revenue
         FROM orders o
         JOIN events e ON e.id = o.event_id
         WHERE o.status = 'paid'`
      : `SELECT COALESCE(SUM(o.total_amount - o.admin_fee), 0) AS total_revenue
         FROM orders o
         JOIN events e ON e.id = o.event_id
         WHERE e.organizer_id = ? AND o.status = 'paid'`;

    const [[revenueStats]] = await pool.query(revenueQuery, params);

   
    const [[adminRevenueStats]] = await pool.query(
      `SELECT COALESCE(SUM(o.admin_fee), 0) AS total_admin_revenue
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
      `SELECT c.name AS name, COUNT(e.id) AS value
       FROM events e JOIN categories c ON c.id = e.category_id
       ${organizerFilter}
       GROUP BY c.name`,
      params,
    );

    const [revenuePerEvent] = await pool.query(
      `SELECT e.title AS name, COALESCE(SUM(o.total_amount), 0) AS pendapatan
       FROM orders o
       JOIN events e ON e.id = o.event_id
       ${organizerFilter}${organizerFilter ? ' AND' : 'WHERE'} o.status = 'paid'
       GROUP BY e.id, e.title
       ORDER BY pendapatan DESC
       LIMIT 5`,
      params,
    );

    let userGrowthQuery = `
      SELECT 
        DATE_FORMAT(created_at, '%b') AS name,
        DATE_FORMAT(created_at, '%Y-%m') AS month_year,
        SUM(CASE WHEN role = 'user' THEN 1 ELSE 0 END) AS users,
        SUM(CASE WHEN role = 'organizer' THEN 1 ELSE 0 END) AS organizers
       FROM users
       GROUP BY month_year, name
       ORDER BY month_year ASC
       LIMIT 6
    `;
    const [userGrowth] = await pool.query(userGrowthQuery);

    let orderStatusQuery = `
      SELECT status AS name, COUNT(*) AS value 
      FROM orders 
      GROUP BY status
    `;

    if (!isAdmin) {
      orderStatusQuery = `
        SELECT o.status AS name, COUNT(*) AS value 
        FROM orders o
        JOIN events e ON e.id = o.event_id
        WHERE e.organizer_id = ?
        GROUP BY o.status
      `;
    }
    const [orderStatusStats] = await pool.query(orderStatusQuery, params);

    return success(res, 200, 'Ringkasan dashboard', {
      total_events: eventCount.total_events,
      total_tickets_sold: Number(ticketStats.total_tickets_sold),
      total_quota: Number(ticketStats.total_quota),
      total_revenue: Number(revenueStats.total_revenue),
      total_admin_revenue: Number(adminRevenueStats.total_admin_revenue),
      pending_verification: Number(orderStats.pending_verification) || 0,
      paid_orders: Number(orderStats.paid_orders) || 0,
      total_orders: orderStats.total_orders,

      events_per_category: salesPerCategory,
      events_per_category_chart: salesPerCategory.map((item) => ({ ...item, value: Number(item.value) })),
      revenue_per_event: revenuePerEvent.map((item) => ({ ...item, pendapatan: Number(item.pendapatan) })),
      user_growth: userGrowth.map((item) => ({ ...item, users: Number(item.users), organizers: Number(item.organizers) })),
      order_status_stats: orderStatusStats.map((item) => ({ ...item, value: Number(item.value) })),
    });
  } catch (err) {
    return fail(res, 500, 'Gagal mengambil ringkasan dashboard', err.message);
  }
}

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

async function getChartData(req, res) {
  try {
    const isAdmin = req.user.role === 'admin';
    const organizerFilter = isAdmin ? '' : 'WHERE e.organizer_id = ?';
    const params = isAdmin ? [] : [req.user.id];

    const [chartData] = await pool.query(
      `SELECT 
        DATE_FORMAT(o.created_at, '%b') AS name,
        DATE_FORMAT(o.created_at, '%Y-%m') AS month_year,
        COALESCE(SUM(o.total_amount), 0) AS pendapatan,
        COALESCE(SUM(o.admin_fee), 0) AS pendapatan_admin, 
        COUNT(o.id) AS pesanan
       FROM orders o
       JOIN events e ON e.id = o.event_id
       ${organizerFilter ? organizerFilter + ' AND' : 'WHERE'} o.status = 'paid'
       GROUP BY month_year, name
       ORDER BY month_year ASC
       LIMIT 6`,
      params,
    );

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
        pendapatan_admin: Number(item.pendapatan_admin),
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
