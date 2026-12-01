import { pool } from "../config/db.js";

export const MaterialModel = {
  // 取得特定課程的所有教材
  async getByCourseId(courseId) {
    const [rows] = await pool.execute(
      `SELECT m.id, m.course_id as courseId, m.uploader_id as uploaderId,
              m.file_name as fileName, m.file_path as filePath,
              m.contains_sensitive_data as containsSensitiveData,
              m.created_at as createdAt,
              COALESCE(
                (SELECT name FROM teachers WHERE teacher_id = m.uploader_id LIMIT 1),
                (SELECT name FROM students WHERE student_id = m.uploader_id LIMIT 1),
                m.uploader_id
              ) AS uploaderName
       FROM course_materials m
       WHERE m.course_id = ?
       ORDER BY m.created_at DESC`,
      [courseId]
    );
    return rows.map((row) => ({ ...row, containsSensitiveData: Boolean(row.containsSensitiveData) }));
  },

  // 儲存新教材資訊
  async create(courseId, uploaderId, fileName, filePath, containsSensitiveData = false) {
    const [result] = await pool.execute(
      "INSERT INTO course_materials (course_id, uploader_id, file_name, file_path, contains_sensitive_data) VALUES (?, ?, ?, ?, ?)",
      [courseId, uploaderId || null, fileName, filePath, containsSensitiveData ? 1 : 0]
    );
    return result.insertId;
  },

  async getById(materialId) {
    const [rows] = await pool.execute(
      `SELECT id, course_id as courseId, uploader_id as uploaderId,
              file_name as fileName, file_path as filePath,
              contains_sensitive_data as containsSensitiveData
       FROM course_materials WHERE id = ?`,
      [materialId]
    );
    if (!rows[0]) return null;
    return { ...rows[0], containsSensitiveData: Boolean(rows[0].containsSensitiveData) };
  },

  async replaceFile(materialId, uploaderId, fileName, filePath, containsSensitiveData = false) {
    await pool.execute(
      "UPDATE course_materials SET uploader_id = ?, file_name = ?, file_path = ?, contains_sensitive_data = ?, created_at = CURRENT_TIMESTAMP WHERE id = ?",
      [uploaderId || null, fileName, filePath, containsSensitiveData ? 1 : 0, materialId],
    );
  },

  async delete(materialId) {
    await pool.execute("DELETE FROM course_materials WHERE id = ?", [materialId]);
  }
};