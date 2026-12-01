import { pool } from "../config/db.js";

export const HomeworkModel = {
  // 建立作業主檔 (需傳入 connection 以支援 Transaction)
  async createHomework(
    connection,
    courseId,
    title,
    deadline,
    description,
    isGroupHomework = false,
    allowLateSubmission = false,
    containsSensitiveData = false,
    deidentifyClassmates = false,
  ) {
    const [result] = await connection.execute(
      `INSERT INTO homeworks
       (course_id, title, deadline, description, attachments_json, is_group_homework, allow_late_submission, contains_sensitive_data, deidentify_classmates)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        courseId,
        title,
        deadline,
        description || "",
        "[]",
        isGroupHomework ? 1 : 0,
        allowLateSubmission ? 1 : 0,
        containsSensitiveData ? 1 : 0,
        deidentifyClassmates ? 1 : 0,
      ]
    );
    return result.insertId;
  },

  async updateHomeworkAttachments(connection, hwId, attachmentsJson) {
    await connection.execute(
      "UPDATE homeworks SET attachments_json = ? WHERE id = ?",
      [attachmentsJson, hwId]
    );
  },

  async updateHomeworkById(
    connection,
    hwId,
    {
      title,
      deadline,
      description,
      isGroupHomework = false,
      allowLateSubmission = false,
      containsSensitiveData = false,
      deidentifyClassmates = false,
      resetGradeNotice = false,
    },
  ) {
    await connection.execute(
      `UPDATE homeworks
       SET title = ?, deadline = ?, description = ?, is_group_homework = ?, allow_late_submission = ?,
           contains_sensitive_data = ?, deidentify_classmates = ?
           ${resetGradeNotice ? ", grade_notified_at = NULL" : ""}
       WHERE id = ?`,
      [
        title,
        deadline,
        description,
        isGroupHomework ? 1 : 0,
        allowLateSubmission ? 1 : 0,
        containsSensitiveData ? 1 : 0,
        deidentifyClassmates ? 1 : 0,
        hwId,
      ]
    );
  },

  async deleteSubmissionsByHomeworkId(hwId) {
    await pool.execute("DELETE FROM homework_submissions WHERE homework_id = ?", [hwId]);
  },

  async deleteQuestionsByHomeworkId(connection, hwId) {
    const sql = "DELETE FROM homework_questions WHERE homework_id = ?";
    if (connection) {
      await connection.execute(sql, [hwId]);
    } else {
      await pool.execute(sql, [hwId]);
    }
  },

  async deleteHomeworkById(hwId) {
    await pool.execute("DELETE FROM homeworks WHERE id = ?", [hwId]);
  },

  /**
   * 編輯作業時就地更新子題：保留原本的子題 id，
   * 已開著的學生/批改頁面再呼叫 AI 時仍找得到題目，並讀到最新的 prompt
   */
  async syncQuestions(connection, hwId, questions) {
    const [existingRows] = await connection.execute(
      "SELECT id FROM homework_questions WHERE homework_id = ? ORDER BY question_order",
      [hwId],
    );
    const existingIds = existingRows.map((row) => row.id);
    const sendsIds = questions.some((q) => q.id);
    const keptIds = new Set();

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      // 前端有帶 id 就依 id 對應；舊版前端沒帶 id 時依題號順序對應
      const targetId = sendsIds
        ? (existingIds.includes(Number(q.id)) ? Number(q.id) : null)
        : existingIds[i] ?? null;
      if (!targetId) {
        await this.createQuestions(connection, hwId, [q], i);
        continue;
      }
      keptIds.add(targetId);
      const fileName = q.fileName || q.file_name || null;
      const filePath = q.filePath || q.file_path || null;
      await connection.execute(
        `UPDATE homework_questions
         SET question_order = ?, title = ?, description = ?, answer_format = ?, has_attachment = ?,
             file_name = ?, file_path = ?, ai_prompt = ?, discussion_prompt = ?
         WHERE id = ? AND homework_id = ?`,
        [
          i + 1,
          q.title,
          q.description || "",
          q.answerFormat,
          filePath ? 1 : 0,
          fileName,
          filePath,
          q.aiPrompt || q.ai_prompt || q.gradingPrompt || "",
          q.discussionPrompt || q.discussion_prompt || "",
          targetId,
          hwId,
        ],
      );
    }

    for (const id of existingIds) {
      if (!keptIds.has(id)) {
        await connection.execute("DELETE FROM homework_questions WHERE id = ?", [id]);
      }
    }
  },

  // 建立作業子題
  async createQuestions(connection, hwId, questions, startIndex = 0) {
    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const fileName = q.fileName || q.file_name || null;
      const filePath = q.filePath || q.file_path || null;
      await connection.execute(
        `INSERT INTO homework_questions
        (homework_id, question_order, title, description, answer_format, has_attachment, file_name, file_path, ai_prompt, discussion_prompt)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hwId,
          startIndex + i + 1,
          q.title,
          q.description || "",
          q.answerFormat,
          filePath ? 1 : 0,
          fileName,
          filePath,
          q.aiPrompt || q.ai_prompt || q.gradingPrompt || "",
          q.discussionPrompt || q.discussion_prompt || "",
        ]
      );
    }
  },

  async getHomeworksByCourse(courseId, includeGroupHomework = false) {
    const [rows] = await pool.execute(
      `SELECT id, title, deadline, description, is_group_homework
       FROM homeworks
       WHERE course_id = ? AND (? = 1 OR is_group_homework = 0)
       ORDER BY id DESC`,
      [courseId, includeGroupHomework ? 1 : 0]
    );
    return rows;
  },

  async getHomeworkById(hwId) {
    const [rows] = await pool.execute("SELECT * FROM homeworks WHERE id = ?", [hwId]);
    return rows[0] || null;
  },

  async getQuestionsByHomework(hwId) {
    const [rows] = await pool.execute(
      "SELECT * FROM homework_questions WHERE homework_id = ? ORDER BY question_order",
      [hwId]
    );
    return rows;
  },

  // 學生端：取得繳交紀錄
  async getStudentSubmission(hwId, studentId, groupId = null) {
    const ownerClause = groupId === null
      ? "student_id = ? AND group_id IS NULL"
      : "group_id = ?";
    const params = groupId === null ? [hwId, studentId] : [hwId, groupId];
    const [rows] = await pool.execute(
      `
      SELECT hs.id, hs.answer_text, hs.file_name, hs.file_path, hs.files_json,
             hs.score, hs.feedback, hs.graded_details, hs.graded_at, hs.is_submitted,
             hs.submitted_at,
             (h.deadline IS NOT NULL AND hs.submitted_at > h.deadline) AS is_late
      FROM homework_submissions hs
      JOIN homeworks h ON h.id = hs.homework_id
      WHERE hs.homework_id = ? AND ${ownerClause.replace("student_id", "hs.student_id").replace("group_id", "hs.group_id")}
      `,
      params,
    );
    return rows[0] || null;
  },

  // 老師端：取得該作業所有學生的繳交狀況與評分狀態（僅計入正式繳交）
  async getHomeworkStats(hwId) {
    const [rows] = await pool.execute(
      `SELECT
         SUM(CASE WHEN is_submitted = 1 THEN 1 ELSE 0 END) as submitCount,
         SUM(CASE WHEN is_submitted = 1 AND score IS NOT NULL THEN 1 ELSE 0 END) as gradedCount
       FROM homework_submissions
       WHERE homework_id = ?`,
      [hwId]
    );
    return rows[0];
  },

  /**
   * 學生繳交作業 (Upsert)：
   * - 未提供新檔案時，沿用原本的 file_name / file_path（COALESCE）
   * - 一律將 is_submitted 設為 1，並更新 submitted_at
   */
  async upsertSubmission(hwId, studentId, answerText, correctFileName, filePath) {
    const sql = `
      INSERT INTO homework_submissions (homework_id, student_id, answer_text, file_name, file_path, is_submitted)
      VALUES (?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        answer_text = VALUES(answer_text),
        file_name = COALESCE(VALUES(file_name), file_name),
        file_path = COALESCE(VALUES(file_path), file_path),
        is_submitted = 1,
        submitted_at = CURRENT_TIMESTAMP
    `;
    await pool.execute(sql, [
      hwId, studentId, answerText || null, correctFileName, filePath
    ]);

    const [rows] = await pool.execute(
      "SELECT id FROM homework_submissions WHERE homework_id = ? AND student_id = ?",
      [hwId, studentId]
    );
    return rows[0]?.id;
  },

  /** 在 transaction 中鎖住學生或小組這份繳交，回傳是否已批改。 */
  async lockSubmissionForUpdate(hwId, studentId, conn, groupId = null) {
    const ownerClause = groupId === null
      ? "student_id = ? AND group_id IS NULL"
      : "group_id = ?";
    const params = groupId === null ? [hwId, studentId] : [hwId, groupId];
    const [rows] = await conn.execute(
      `SELECT graded_at FROM homework_submissions
       WHERE homework_id = ? AND ${ownerClause} FOR UPDATE`,
      params,
    );
    return { graded: rows[0]?.graded_at != null };
  },

  async saveSubmissionPayload(
    hwId,
    studentId,
    answerText,
    filesJson,
    legacyFileName,
    legacyFilePath,
    groupId = null,
    conn = pool,
    containsSensitiveData = false,
  ) {
    const ownerStudentId = groupId === null ? studentId : null;
    const sql = `
      INSERT INTO homework_submissions
        (homework_id, student_id, group_id, answer_text, file_name, file_path, files_json, contains_sensitive_data, is_submitted)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
      ON DUPLICATE KEY UPDATE
        group_id = VALUES(group_id),
        answer_text = VALUES(answer_text),
        file_name = VALUES(file_name),
        file_path = VALUES(file_path),
        files_json = VALUES(files_json),
        contains_sensitive_data = VALUES(contains_sensitive_data),
        is_submitted = 1,
        submitted_at = CURRENT_TIMESTAMP
    `;
    await conn.execute(sql, [
      hwId,
      ownerStudentId,
      groupId,
      answerText || null,
      legacyFileName,
      legacyFilePath,
      filesJson,
      containsSensitiveData ? 1 : 0,
    ]);
    const [rows] = await conn.execute(
      `SELECT id FROM homework_submissions
       WHERE homework_id = ? AND ${groupId === null ? "student_id = ? AND group_id IS NULL" : "group_id = ?"}`,
      groupId === null ? [hwId, studentId] : [hwId, groupId],
    );
    return rows[0]?.id;
  },

  /**
   * 學生收回作業：保留作答內容與檔案，僅標記為未繳交。
   * 條件寫在 WHERE 裡，老師在檢查之後才批改也不會被收回；回傳是否真的收回。
   */
  async markSubmissionUnsubmitted(hwId, studentId, groupId = null) {
    const ownerClause = groupId === null
      ? "student_id = ? AND group_id IS NULL"
      : "group_id = ?";
    const params = groupId === null ? [hwId, studentId] : [hwId, groupId];
    const [result] = await pool.execute(
      `UPDATE homework_submissions SET is_submitted = 0
       WHERE homework_id = ? AND ${ownerClause} AND is_submitted = 1 AND graded_at IS NULL`,
      params,
    );
    return result.affectedRows > 0;
  },

  async deleteSubmission(hwId, studentId, groupId = null) {
    const sql = groupId === null
      ? "DELETE FROM homework_submissions WHERE homework_id = ? AND student_id = ? AND group_id IS NULL"
      : "DELETE FROM homework_submissions WHERE homework_id = ? AND group_id = ?";
    await pool.execute(sql, groupId === null ? [hwId, studentId] : [hwId, groupId]);
  },

  // 老師端：取得單一作業的所有繳交清單
  async getSubmissionsList(hwId) {
    // 舊查詢（保留參考）：包含 ai_estimated_score、ai_estimated_at 等欄位
    // const [rows] = await pool.execute(
    //   "SELECT id, student_id as studentId, submitted_at as submittedAt, score, feedback, ai_estimated_score as aiEstimatedScore, ai_estimated_at as aiEstimatedAt FROM homework_submissions WHERE homework_id = ?",
    //   [hwId]
    // );
    const [rows] = await pool.execute(
      `
      SELECT
        hs.id,
        hs.student_id as studentId,
        COALESCE(g.name, s.name, hs.student_id) as studentName,
        hs.group_id as groupId,
        hs.submitted_at as submittedAt,
        hs.score,
        hs.feedback,
        hs.answer_text as answerText,
        hs.file_name as fileName,
        hs.file_path as filePath,
        hs.files_json as filesJson,
        (h.deadline IS NOT NULL AND hs.submitted_at > h.deadline) AS isLate
      FROM homework_submissions hs
      JOIN homeworks h ON h.id = hs.homework_id
      LEFT JOIN students s ON s.student_id = hs.student_id
      LEFT JOIN course_groups g ON g.id = hs.group_id
      WHERE hs.homework_id = ? AND hs.is_submitted = 1
      `,
      [hwId]
    );
    return rows;
  },

  // 老師端：取得單一繳交的詳細內容
  async getSubmissionDetail(submissionId) {
    const [rows] = await pool.execute(
      `SELECT hs.*, hs.student_id as studentId, COALESCE(g.name, s.name, hs.student_id) as studentName, hs.group_id as groupId, hs.submitted_at as submittedAt, hs.answer_text as answerText,
              h.title as homeworkTitle, h.course_id as courseCode,
              (h.deadline IS NOT NULL AND hs.submitted_at > h.deadline) AS isLate
       FROM homework_submissions hs
       JOIN homeworks h ON h.id = hs.homework_id
       LEFT JOIN students s ON s.student_id = hs.student_id
       LEFT JOIN course_groups g ON g.id = hs.group_id
       WHERE hs.id = ?`,
      [submissionId]
    );
    return rows[0] || null;
  },

  // 老師批改評分寫入
  async updateGrade(submissionId, score, feedback, gradedDetails) {
    await pool.execute(
      "UPDATE homework_submissions SET score = ?, feedback = ?, graded_details = ?, graded_at = CURRENT_TIMESTAMP WHERE id = ?",
      [
        score ?? null,
        feedback ?? null,
        gradedDetails ? JSON.stringify(gradedDetails) : null,
        submissionId
      ]
    );
  },

  // 取得歷程紀錄
  async getSubmissionHistoryLogs(submissionId) {
    const [rows] = await pool.execute(
      "SELECT id, event_type as eventType, payload_json as payloadJson, created_at as createdAt FROM homework_submission_histories WHERE submission_id = ? ORDER BY created_at DESC",
      [submissionId]
    );
    return rows;
  }
};
