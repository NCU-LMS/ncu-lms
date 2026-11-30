import { pool } from "../config/db.js";

function sanitizeLimit(value, fallback = 10, max = 50) {
  const num = Math.trunc(Number(value));
  if (!Number.isFinite(num) || num < 1) return fallback;
  return Math.min(num, max);
}

/**
 * 課程資料 MCP 專用查詢層（Model）。
 * 僅負責參數化 SQL 存取；身分綁定與去識別化由上層 MCP Server / Service 處理。
 */
export const CourseMcpModel = {
  async findCourseAndStudent(courseCode, studentCode) {
    const [courseRows] = await pool.execute(
      `SELECT id, course_code, course_name, description, academic_year
       FROM courses
       WHERE course_code = ?
       LIMIT 1`,
      [courseCode],
    );
    const [studentRows] = await pool.execute(
      `SELECT id, name, student_id
       FROM students
       WHERE student_id = ?
       LIMIT 1`,
      [studentCode],
    );
    return {
      course: courseRows[0] || null,
      student: studentRows[0] || null,
    };
  },

  /**
   * 驗證學生／助教是否為該課程有效修課成員（非 dropped）。
   */
  async getActiveEnrollmentRole(courseId, studentDbId) {
    const [rows] = await pool.execute(
      `SELECT COALESCE(role, 'student') AS role
       FROM enrollments
       WHERE course_id = ? AND student_id = ? AND COALESCE(role, 'student') <> 'dropped'
       LIMIT 1`,
      [courseId, studentDbId],
    );
    return rows[0]?.role || null;
  },

  async getCourseOverview(courseId, courseCode) {
    const [courseRows] = await pool.execute(
      `SELECT id, course_code, course_name, description, academic_year
       FROM courses
       WHERE id = ?
       LIMIT 1`,
      [courseId],
    );
    const [teachers] = await pool.execute(
      `SELECT t.name
       FROM teacher_courses tc
       JOIN teachers t ON t.id = tc.teacher_id
       WHERE tc.course_id = ?
       ORDER BY t.id ASC`,
      [courseId],
    );
    const [tas] = await pool.execute(
      `SELECT s.name
       FROM enrollments e
       JOIN students s ON s.id = e.student_id
       WHERE e.course_id = ? AND e.role = 'ta'
       ORDER BY s.id ASC`,
      [courseId],
    );
    const [[counts]] = await pool.execute(
      `SELECT
         (SELECT COUNT(*) FROM announcements WHERE course_id = ?) AS announcement_count,
         (SELECT COUNT(*) FROM course_materials WHERE course_id = ?) AS material_count,
         (SELECT COUNT(*) FROM homeworks WHERE course_id = ?) AS homework_count,
         (SELECT COUNT(*) FROM discussion_rooms WHERE course_id = ?) AS discussion_count,
         (SELECT COUNT(*) FROM AIQuizzes WHERE courseId = ?) AS quiz_count`,
      [courseId, courseCode, courseCode, courseId, courseCode],
    );

    return {
      course: courseRows[0] || null,
      teachers: teachers.map((t) => t.name),
      tas: tas.map((t) => t.name),
      counts: {
        announcements: Number(counts?.announcement_count || 0),
        materials: Number(counts?.material_count || 0),
        homeworks: Number(counts?.homework_count || 0),
        discussions: Number(counts?.discussion_count || 0),
        quizzes: Number(counts?.quiz_count || 0),
      },
    };
  },

  // --- 公告 ---
  async listAnnouncements(courseId, studentDbId, { limit = 10, keyword = "", onlyUnread = false } = {}) {
    const safeLimit = sanitizeLimit(limit, 10, 30);
    const params = [studentDbId, courseId];
    const conditions = ["a.course_id = ?"];

    if (keyword && keyword.trim()) {
      const like = `%${keyword.trim()}%`;
      conditions.push("(a.title LIKE ? OR a.content LIKE ?)");
      params.push(like, like);
    }
    if (onlyUnread) {
      conditions.push("ar.id IS NULL");
    }

    const [rows] = await pool.execute(
      `SELECT a.id, a.title, a.content, a.is_pinned, a.created_at, a.attachments_json,
              CASE WHEN ar.id IS NULL THEN 0 ELSE 1 END AS is_read
       FROM announcements a
       LEFT JOIN announcement_reads ar
         ON ar.announcement_id = a.id AND ar.student_id = ?
       WHERE ${conditions.join(" AND ")}
       ORDER BY a.is_pinned DESC, a.created_at DESC, a.id DESC
       LIMIT ${safeLimit}`,
      params,
    );
    return rows;
  },

  async getAnnouncementById(courseId, announcementId) {
    const [rows] = await pool.execute(
      `SELECT id, title, content, is_pinned, created_at, attachments_json
       FROM announcements
       WHERE course_id = ? AND id = ?
       LIMIT 1`,
      [courseId, announcementId],
    );
    return rows[0] || null;
  },

  // --- 教材 ---
  async listMaterials(courseCode, { limit = 20, keyword = "" } = {}) {
    const safeLimit = sanitizeLimit(limit, 20, 50);
    const params = [courseCode];
    const conditions = ["course_id = ?"];

    if (keyword && keyword.trim()) {
      conditions.push("file_name LIKE ?");
      params.push(`%${keyword.trim()}%`);
    }

    const [rows] = await pool.execute(
      `SELECT id, file_name, file_path, created_at
       FROM course_materials
       WHERE ${conditions.join(" AND ")}
       ORDER BY created_at DESC, id DESC
       LIMIT ${safeLimit}`,
      params,
    );
    return rows;
  },

  async getMaterialById(courseCode, materialId) {
    const [rows] = await pool.execute(
      `SELECT id, file_name, file_path, created_at
       FROM course_materials
       WHERE course_id = ? AND id = ?
       LIMIT 1`,
      [courseCode, materialId],
    );
    return rows[0] || null;
  },

  // --- 作業與子題（注意：homeworks.course_id 存的是 course_code） ---
  async listHomeworks(courseCode, { limit = 20, keyword = "", onlyUpcoming = false } = {}) {
    const safeLimit = sanitizeLimit(limit, 20, 50);
    const params = [courseCode];
    const conditions = ["course_id = ?"];

    if (keyword && keyword.trim()) {
      const like = `%${keyword.trim()}%`;
      conditions.push("(title LIKE ? OR description LIKE ?)");
      params.push(like, like);
    }
    if (onlyUpcoming) {
      conditions.push("(deadline IS NULL OR deadline >= NOW())");
    }

    const [rows] = await pool.execute(
      `SELECT id, title, description, deadline, is_group_homework, allow_late_submission, attachments_json
       FROM homeworks
       WHERE ${conditions.join(" AND ")}
       ORDER BY deadline IS NULL, deadline ASC, id DESC
       LIMIT ${safeLimit}`,
      params,
    );
    return rows;
  },

  async getHomeworkDetail(courseCode, homeworkId) {
    const [hwRows] = await pool.execute(
      `SELECT id, title, description, deadline, is_group_homework, allow_late_submission, attachments_json
       FROM homeworks
       WHERE course_id = ? AND id = ?
       LIMIT 1`,
      [courseCode, homeworkId],
    );
    if (!hwRows.length) return null;

    // 刻意不查詢 ai_prompt 與 discussion_prompt，避免洩漏評分準則或教師內部指示
    const [questions] = await pool.execute(
      `SELECT id, question_order, title, description, answer_format
       FROM homework_questions
       WHERE homework_id = ?
       ORDER BY question_order ASC, id ASC`,
      [homeworkId],
    );

    return {
      homework: hwRows[0],
      questions,
    };
  },

  // --- 學生小組 ---
  async getStudentGroups(courseId, studentUsername) {
    const [rows] = await pool.execute(
      `SELECT g.id, g.name, g.recruitment_enabled, g.recruitment_message,
              (g.leader_student_id = ?) AS is_leader,
              (SELECT COUNT(*) FROM course_group_memberships m2 WHERE m2.group_id = g.id) AS member_count
       FROM course_group_memberships gm
       JOIN course_groups g ON g.id = gm.group_id
       WHERE gm.course_id = ? AND gm.student_id = ?
       ORDER BY g.id ASC`,
      [studentUsername, courseId, studentUsername],
    );
    return rows;
  },

  // --- 學生個人作業繳交狀態（含個人與小組作業） ---
  async getStudentHomeworkStatus(courseId, courseCode, studentUsername) {
    const [rows] = await pool.execute(
      `SELECT
         h.id AS homework_id,
         h.title,
         h.deadline,
         h.is_group_homework,
         h.allow_late_submission,
         s.id AS submission_id,
         COALESCE(s.is_submitted, 0) AS is_submitted,
         s.submitted_at,
         s.graded_at,
         (h.deadline IS NOT NULL AND s.submitted_at IS NOT NULL AND s.submitted_at > h.deadline) AS is_late,
         g.name AS submitted_group_name
       FROM homeworks h
       LEFT JOIN homework_submissions s
         ON s.homework_id = h.id
        AND (
          (h.is_group_homework = 0 AND s.student_id = ? AND s.group_id IS NULL)
          OR (
            h.is_group_homework = 1
            AND s.group_id IN (
              SELECT gm.group_id
              FROM course_group_memberships gm
              WHERE gm.course_id = ? AND gm.student_id = ?
            )
          )
        )
       LEFT JOIN course_groups g ON g.id = s.group_id
       WHERE h.course_id = ?
       ORDER BY h.deadline IS NULL, h.deadline ASC, h.id ASC`,
      [studentUsername, courseId, studentUsername, courseCode],
    );
    return rows;
  },

  // --- 學生個人成績與全班統計 ---
  async getStudentGradesWithStats(courseId, courseCode, studentUsername, homeworkId = null) {
    const params = [studentUsername, courseId, studentUsername, courseCode];
    let hwFilter = "";
    if (homeworkId != null) {
      hwFilter = " AND h.id = ?";
      params.push(homeworkId);
    }

    const [rows] = await pool.execute(
      `SELECT
         h.id AS homework_id,
         h.title,
         h.deadline,
         h.is_group_homework,
         COALESCE(s.is_submitted, 0) AS is_submitted,
         s.score,
         s.feedback,
         s.submitted_at,
         s.graded_at,
         stats.avg_score,
         stats.max_score,
         stats.min_score,
         stats.submitted_count,
         stats.graded_count
       FROM homeworks h
       LEFT JOIN homework_submissions s
         ON s.homework_id = h.id
        AND (
          (h.is_group_homework = 0 AND s.student_id = ? AND s.group_id IS NULL)
          OR (
            h.is_group_homework = 1
            AND s.group_id IN (
              SELECT gm.group_id
              FROM course_group_memberships gm
              WHERE gm.course_id = ? AND gm.student_id = ?
            )
          )
        )
       LEFT JOIN (
         SELECT
           homework_id,
           AVG(CASE WHEN score REGEXP '^[0-9]+(\\.[0-9]+)?$' THEN CAST(score AS DECIMAL(10, 2)) END) AS avg_score,
           MAX(CASE WHEN score REGEXP '^[0-9]+(\\.[0-9]+)?$' THEN CAST(score AS DECIMAL(10, 2)) END) AS max_score,
           MIN(CASE WHEN score REGEXP '^[0-9]+(\\.[0-9]+)?$' THEN CAST(score AS DECIMAL(10, 2)) END) AS min_score,
           SUM(CASE WHEN is_submitted = 1 THEN 1 ELSE 0 END) AS submitted_count,
           SUM(CASE WHEN score IS NOT NULL AND score <> '' THEN 1 ELSE 0 END) AS graded_count
         FROM homework_submissions
         GROUP BY homework_id
       ) stats ON stats.homework_id = h.id
       WHERE h.course_id = ?${hwFilter}
       ORDER BY h.deadline IS NULL, h.deadline ASC, h.id ASC`,
      params,
    );
    return rows;
  },

  // --- 討論區 ---
  async listDiscussions(courseId, { limit = 15, keyword = "" } = {}) {
    const safeLimit = sanitizeLimit(limit, 15, 40);
    const params = [courseId];
    const conditions = ["r.course_id = ?"];

    if (keyword && keyword.trim()) {
      const like = `%${keyword.trim()}%`;
      conditions.push("(r.title LIKE ? OR r.content LIKE ?)");
      params.push(like, like);
    }

    const [rows] = await pool.execute(
      `SELECT r.id, r.title, r.content, r.file_path, r.created_at,
              (SELECT COUNT(*) FROM threads t WHERE t.room_id = r.id) AS thread_count
       FROM discussion_rooms r
       WHERE ${conditions.join(" AND ")}
       ORDER BY r.created_at DESC, r.id DESC
       LIMIT ${safeLimit}`,
      params,
    );
    return rows;
  },

  async getDiscussionDetail(courseId, roomId, { threadLimit = 30 } = {}) {
    const safeLimit = sanitizeLimit(threadLimit, 30, 60);
    const [rooms] = await pool.execute(
      `SELECT id, title, content, file_path, created_at
       FROM discussion_rooms
       WHERE course_id = ? AND id = ?
       LIMIT 1`,
      [courseId, roomId],
    );
    if (!rooms.length) return null;

    // 刻意不回傳真實姓名與帳號，只傳 role 與匿名鍵供上層去識別化
    const [threads] = await pool.execute(
      `SELECT
         t.id,
         t.parent_thread_id,
         t.student_id AS author_key,
         CASE
           WHEN t.student_id = 'AI' THEN 'ai'
           WHEN EXISTS (
             SELECT 1
             FROM enrollments e
             JOIN students s ON s.id = e.student_id
             WHERE s.student_id = a.username AND e.course_id = ? AND e.role = 'ta'
           ) THEN 'ta'
           ELSE COALESCE(a.role, 'student')
         END AS author_role,
         t.content,
         t.created_at
       FROM threads t
       LEFT JOIN accounts a
         ON t.student_id <> 'AI'
        AND CAST(a.id AS CHAR) = CAST(t.student_id AS CHAR)
       WHERE t.room_id = ?
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ${safeLimit}`,
      [courseId, roomId],
    );

    return {
      room: rooms[0],
      threads: threads.reverse(),
    };
  },

  // --- AI 測驗 ---
  async listQuizzes(courseCode, { limit = 15 } = {}) {
    const safeLimit = sanitizeLimit(limit, 15, 40);
    const [rows] = await pool.execute(
      `SELECT q.id, q.title, q.deadline, q.createdAt,
              (SELECT COUNT(*) FROM AIQuestions aq WHERE aq.quizId = q.id) AS question_count
       FROM AIQuizzes q
       WHERE q.courseId = ?
       ORDER BY q.createdAt DESC
       LIMIT ${safeLimit}`,
      [courseCode],
    );
    return rows;
  },

  async getQuizDetail(courseCode, quizId, studentUsername, includeStudentStatus = false) {
    const [quizzes] = await pool.execute(
      `SELECT id, title, deadline, createdAt
       FROM AIQuizzes
       WHERE courseId = ? AND id = ?
       LIMIT 1`,
      [courseCode, quizId],
    );
    if (!quizzes.length) return null;

    // 刻意不查詢 discussionPrompt（評分與回饋引導指示）
    const [questions] = await pool.execute(
      `SELECT id, questionText
       FROM AIQuestions
       WHERE quizId = ?`,
      [quizId],
    );

    let studentAnswers = [];
    if (includeStudentStatus && studentUsername) {
      const [answers] = await pool.execute(
        `SELECT sa.questionId, sa.answerText, sa.aiFeedback, sa.submitTime
         FROM StudentAnswers sa
         JOIN AIQuestions aq ON aq.id = sa.questionId
         WHERE aq.quizId = ? AND sa.studentId = ?
         ORDER BY sa.submitTime DESC`,
        [quizId, studentUsername],
      );
      studentAnswers = answers;
    }

    return {
      quiz: quizzes[0],
      questions,
      studentAnswers,
    };
  },

  async getUpcomingUnsubmittedHomeworks(courseId, courseCode, studentUsername) {
    const [rows] = await pool.execute(
      `SELECT h.id, h.title, h.deadline, h.is_group_homework
       FROM homeworks h
       LEFT JOIN homework_submissions s
         ON s.homework_id = h.id
        AND s.is_submitted = 1
        AND (
          (h.is_group_homework = 0 AND s.student_id = ? AND s.group_id IS NULL)
          OR (
            h.is_group_homework = 1
            AND s.group_id IN (
              SELECT gm.group_id
              FROM course_group_memberships gm
              WHERE gm.course_id = ? AND gm.student_id = ?
            )
          )
        )
       WHERE h.course_id = ?
         AND h.deadline >= NOW()
         AND s.id IS NULL
       ORDER BY h.deadline ASC, h.id ASC`,
      [studentUsername, courseId, studentUsername, courseCode],
    );
    return rows;
  },
};
