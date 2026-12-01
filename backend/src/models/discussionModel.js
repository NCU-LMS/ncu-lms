import { pool } from "../config/db.js";

// threads.student_id 是字串、accounts.id 是數字。比較時兩邊都 CAST 成字串，
// 讓兩邊用同一個連線定序；只轉一邊在預設定序為 utf8mb4_0900_ai_ci 的資料庫會報定序衝突。
export const DiscussionModel = {
  async getRoomsByCourseId(courseId) {
    const [rows] = await pool.execute(
      `SELECT r.id, r.title, r.created_at as date,
              COALESCE(
                (SELECT name FROM teachers WHERE teacher_id = r.created_by LIMIT 1),
                (SELECT name FROM students WHERE student_id = r.created_by LIMIT 1),
                (
                  SELECT COALESCE(tchr.name, stu.name, acc.username)
                  FROM threads th
                  LEFT JOIN accounts acc
                    ON th.student_id <> 'AI'
                   AND CAST(acc.id AS CHAR) = CAST(th.student_id AS CHAR)
                  LEFT JOIN teachers tchr ON tchr.teacher_id = acc.username
                  LEFT JOIN students stu ON stu.student_id = acc.username
                  WHERE th.room_id = r.id AND th.parent_thread_id IS NULL AND th.student_id <> 'AI'
                  ORDER BY th.created_at ASC
                  LIMIT 1
                ),
                r.created_by,
                '未知'
              ) AS author
       FROM discussion_rooms r
       WHERE r.course_id = ?
       ORDER BY r.created_at DESC`,
      [courseId]
    );
    return rows;
  },

  async createRoom(
    courseId,
    title,
    content,
    aiPrompt,
    filePath,
    createdBy = null,
    containsSensitiveData = false,
    deidentifyClassmates = false,
  ) {
    const isSensitive = containsSensitiveData ? 1 : 0;
    const [result] = await pool.execute(
      `INSERT INTO discussion_rooms
       (course_id, title, content, ai_prompt, file_path, created_by, file_contains_sensitive_data, contains_sensitive_data, deidentify_classmates)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        courseId,
        title,
        content || "",
        aiPrompt || "",
        filePath,
        createdBy,
        filePath ? isSensitive : 0,
        isSensitive,
        deidentifyClassmates ? 1 : 0,
      ]
    );
    return result.insertId;
  },

  async deleteRoom(roomId) {
    return pool.execute("DELETE FROM discussion_rooms WHERE id = ?", [roomId]);
  },

  async getRoomById(roomId) {
    const [rows] = await pool.execute(
      `SELECT r.id, r.title, r.content, r.ai_prompt, r.file_path,
              r.file_contains_sensitive_data, r.contains_sensitive_data, r.deidentify_classmates,
              r.created_by, r.course_id, c.course_code, c.course_name
       FROM discussion_rooms r
       LEFT JOIN courses c ON c.id = r.course_id
       WHERE r.id = ?`,
      [roomId]
    );
    return rows[0];
  },

  async getThreadsByRoomId(roomId) {
    const [rows] = await pool.execute(`
      SELECT t.*, 
             -- 助教是課程層級身分，要看留言者在這個討論區所屬課程的身分
             CASE WHEN EXISTS (
               SELECT 1 FROM enrollments e
               JOIN students s ON s.id = e.student_id
               JOIN discussion_rooms dr ON dr.id = t.room_id
               WHERE s.student_id = a.username AND e.course_id = dr.course_id AND e.role = 'ta'
             ) THEN 'ta' ELSE IFNULL(a.role, 'ai') END as role,
             a.username as author_username,
             CASE WHEN t.student_id = 'AI' THEN 'AI 助教'
                  WHEN a.role = 'teacher' THEN (SELECT name FROM teachers WHERE teacher_id = a.username LIMIT 1)
                  ELSE (SELECT name FROM students WHERE student_id = a.username LIMIT 1)
             END as author_name
      FROM threads t
      LEFT JOIN accounts a ON t.student_id <> 'AI' AND CAST(a.id AS CHAR) = CAST(t.student_id AS CHAR)
      WHERE t.room_id = ?
      ORDER BY t.created_at ASC
    `, [roomId]);
    return rows;
  },

  async getThreadById(threadId) {
    const [rows] = await pool.execute(
      `SELECT t.id, t.room_id, t.student_id, t.content, a.username AS author_username, a.role
       FROM threads t
       LEFT JOIN accounts a ON t.student_id <> 'AI' AND CAST(a.id AS CHAR) = CAST(t.student_id AS CHAR)
       WHERE t.id = ?`,
      [threadId],
    );
    return rows[0] || null;
  },

  async updateThreadContent(threadId, content) {
    await pool.execute("UPDATE threads SET content = ? WHERE id = ?", [content, threadId]);
  },

  async deleteThread(threadId) {
    await pool.execute("DELETE FROM threads WHERE id = ?", [threadId]);
  },

  async updateRoom(
    roomId,
    { title, content, aiPrompt, filePath, clearFile, containsSensitiveData, fileContainsSensitiveData, deidentifyClassmates },
  ) {
    const room = await this.getRoomById(roomId);
    if (!room) return;
    const nextFilePath = clearFile ? null : filePath || room.file_path;
    const rawSensitive = containsSensitiveData !== undefined ? containsSensitiveData : fileContainsSensitiveData;
    const nextSensitive =
      rawSensitive !== undefined
        ? Boolean(rawSensitive)
        : Boolean(room.contains_sensitive_data || room.file_contains_sensitive_data);
    const nextDeidentifyClassmates =
      deidentifyClassmates !== undefined
        ? Boolean(deidentifyClassmates)
        : Boolean(room.deidentify_classmates);
    await pool.execute(
      `UPDATE discussion_rooms
       SET title = ?, content = ?, ai_prompt = ?, file_path = ?,
           file_contains_sensitive_data = ?, contains_sensitive_data = ?, deidentify_classmates = ?
       WHERE id = ?`,
      [
        title ?? room.title,
        content ?? room.content,
        aiPrompt ?? room.ai_prompt,
        nextFilePath,
        nextFilePath && nextSensitive ? 1 : 0,
        nextSensitive ? 1 : 0,
        nextDeidentifyClassmates ? 1 : 0,
        roomId,
      ],
    );
  },

  async createThread(roomId, studentDbId, content, parentThreadId, containsSensitiveData = false) {
    const [result] = await pool.execute(
      "INSERT INTO threads (room_id, student_id, content, parent_thread_id, contains_sensitive_data) VALUES (?, ?, ?, ?, ?)",
      [roomId, studentDbId, content, parentThreadId || null, containsSensitiveData ? 1 : 0]
    );
    return result.insertId;
  },

  // 取得單一留言的父層資訊 (供 AI 追溯歷史紀錄使用)
  async getParentThreadInfo(threadId) {
    const [rows] = await pool.execute(`
      SELECT t.parent_thread_id, t.content, t.student_id, t.contains_sensitive_data,
             a.username AS author_username,
             CASE WHEN EXISTS (
               SELECT 1 FROM enrollments e
               JOIN students s ON s.id = e.student_id
               JOIN discussion_rooms dr ON dr.id = t.room_id
               WHERE s.student_id = a.username AND e.course_id = dr.course_id AND e.role = 'ta'
             ) THEN 'ta' ELSE a.role END as acc_role
      FROM threads t
      LEFT JOIN accounts a ON t.student_id <> 'AI' AND CAST(a.id AS CHAR) = CAST(t.student_id AS CHAR)
      WHERE t.id = ?`,
      [threadId]
    );
    return rows[0];
  }
};