import { pool } from "../config/db.js";

//暫時一頁上限為20則公告，最多有1000個分頁
const MAX_ANNOUNCEMENTS = 20;
const MAX_PAGE = 1000;

const normalizePage = (rawPage) => {
  const page = Number.parseInt(rawPage, 10);
  if (!Number.isInteger(page) || page < 1) return 1;
  return Math.min(page, MAX_PAGE);
};

export const siteAnnouncementsModel = {

  async getAnnouncements(rawPage) {
    const page = normalizePage(rawPage);
    const offset = (page - 1) * MAX_ANNOUNCEMENTS;

    const [[{ total }]] = await pool.execute(
      `SELECT COUNT(*) AS total FROM site_announcements WHERE is_hidden = FALSE`
    );

    const [rows] = await pool.execute(
      `SELECT a.id, a.title, a.content, a.category, a.is_pinned, a.created_at
       FROM site_announcements a
       WHERE a.is_hidden = FALSE
       ORDER BY a.is_pinned DESC, a.created_at DESC, a.id DESC
       LIMIT ? OFFSET ?`,
      [MAX_ANNOUNCEMENTS, offset]
    );

    return {
      announcements: rows,
      page,
      pageSize: MAX_ANNOUNCEMENTS,
      total: Number(total),
      totalPages: Math.ceil(Number(total) / MAX_ANNOUNCEMENTS),
    };
  },

  async getById(id){
    const [rows] = await pool.execute(
      `SELECT a.title, a.content, a.category, a.is_pinned, a.created_at
       FROM site_announcements a
       WHERE id = ? AND is_hidden = FALSE`, 
       [id]
    );
    return rows[0] ?? null;
  },

  async create(title, content, category = 'notice', is_pinned = false, conn = pool) {
    return conn.execute(
      ` INSERT INTO site_announcements (title, content, category, is_pinned) VALUES (?, ?, ?, ?)`,
      [title, content, category, is_pinned]
    );
  },

  async update(announcementId, title, content, category, is_pinned) {
    const [result] = await pool.execute(
      `
      UPDATE site_announcements 
      SET title = ?, content = ?, category = ?, is_pinned = ? 
      WHERE id = ?
      `,
      [title, content, category, is_pinned, announcementId],
    );
    return result.affectedRows;
  },

  async delete(announcementId) {
    const [result] = await pool.execute(
      `UPDATE site_announcements SET is_hidden = TRUE WHERE id = ? AND is_hidden = FALSE`,
      [announcementId],
    );
    return result.affectedRows;
  },
};