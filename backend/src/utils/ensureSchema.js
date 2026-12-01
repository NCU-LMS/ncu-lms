import { pool } from "../config/db.js";

/**
 * 啟動時補齊資料庫缺少的資料表、欄位與索引。
 */
const MIGRATIONS = [
  `CREATE TABLE IF NOT EXISTS course_groups (
    id INT AUTO_INCREMENT PRIMARY KEY,
    course_id INT NOT NULL,
    name VARCHAR(100) NOT NULL,
    leader_student_id VARCHAR(128) NULL,
    recruitment_enabled TINYINT(1) NOT NULL DEFAULT 0,
    recruitment_message VARCHAR(1000) NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_course_group_name (course_id, name),
    CONSTRAINT fk_course_groups_course
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS course_group_memberships (
    id INT AUTO_INCREMENT PRIMARY KEY,
    course_id INT NOT NULL,
    group_id INT NOT NULL,
    student_id VARCHAR(128) NOT NULL,
    joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_course_group_student (course_id, group_id, student_id),
    KEY idx_course_group_memberships_group (group_id),
    CONSTRAINT fk_course_group_memberships_course
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    CONSTRAINT fk_course_group_memberships_group
      FOREIGN KEY (group_id) REFERENCES course_groups(id) ON DELETE CASCADE
  )`,
  "ALTER TABLE course_groups ADD COLUMN leader_student_id VARCHAR(128) NULL",
  "ALTER TABLE course_groups ADD COLUMN recruitment_enabled TINYINT(1) NOT NULL DEFAULT 0",
  "ALTER TABLE course_groups ADD COLUMN recruitment_message VARCHAR(1000) NULL",
  "ALTER TABLE courses ADD COLUMN group_max_members INT NOT NULL DEFAULT 4",
  `CREATE TABLE IF NOT EXISTS course_group_applications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    course_id INT NOT NULL,
    group_id INT NOT NULL,
    student_id VARCHAR(128) NOT NULL,
    message VARCHAR(500) NULL,
    status ENUM('pending', 'accepted', 'rejected') NOT NULL DEFAULT 'pending',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uniq_group_application_student (group_id, student_id),
    KEY idx_group_application_queue (course_id, group_id, status),
    CONSTRAINT fk_group_applications_course
      FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
    CONSTRAINT fk_group_applications_group
      FOREIGN KEY (group_id) REFERENCES course_groups(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS course_group_discussion_posts (
    id INT AUTO_INCREMENT PRIMARY KEY,
    group_id INT NOT NULL,
    student_id VARCHAR(128) NOT NULL,
    parent_post_id INT NULL,
    content TEXT NOT NULL,
    attachment_file_name VARCHAR(255) NULL,
    attachment_file_path VARCHAR(500) NULL,
    is_deleted TINYINT(1) NOT NULL DEFAULT 0,
    deleted_by VARCHAR(128) NULL,
    deleted_at DATETIME NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    KEY idx_group_discussion_posts_group (group_id, created_at),
    KEY idx_group_discussion_posts_parent (parent_post_id),
    CONSTRAINT fk_group_discussion_posts_group
      FOREIGN KEY (group_id) REFERENCES course_groups(id) ON DELETE CASCADE,
    CONSTRAINT fk_group_discussion_posts_parent
      FOREIGN KEY (parent_post_id) REFERENCES course_group_discussion_posts(id) ON DELETE CASCADE
  )`,
  "ALTER TABLE course_group_discussion_posts ADD COLUMN attachment_file_name VARCHAR(255) NULL",
  "ALTER TABLE course_group_discussion_posts ADD COLUMN attachment_file_path VARCHAR(500) NULL",
  "ALTER TABLE course_group_discussion_posts ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0",
  "ALTER TABLE course_group_discussion_posts ADD COLUMN deleted_by VARCHAR(128) NULL",
  "ALTER TABLE course_group_discussion_posts ADD COLUMN deleted_at DATETIME NULL",
  "ALTER TABLE courses ADD COLUMN student_group_creation_enabled TINYINT(1) NOT NULL DEFAULT 0",
  "ALTER TABLE homeworks ADD COLUMN is_group_homework TINYINT(1) NOT NULL DEFAULT 0",
  "ALTER TABLE homework_submissions ADD COLUMN group_id INT NULL",
  // homework_submissions：保留收回紀錄需要的旗標
  "ALTER TABLE homework_submissions ADD COLUMN is_submitted TINYINT(1) NOT NULL DEFAULT 1",
  // accounts：強制變更密碼、頭貼、信箱（可為 NULL，不覆寫既有資料）
  "ALTER TABLE accounts ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0",
  "ALTER TABLE accounts ADD COLUMN avatar_url VARCHAR(500) NULL",
  // role in old db is an enum without admin, so change to varchar
  "ALTER TABLE accounts MODIFY COLUMN role VARCHAR(20) NOT NULL",
  `CREATE TABLE IF NOT EXISTS admins (
     id INT AUTO_INCREMENT PRIMARY KEY,
     name VARCHAR(100) NOT NULL,
     admin_id VARCHAR(50) UNIQUE NOT NULL,
     created_at DATETIME DEFAULT CURRENT_TIMESTAMP
   )`,
  // roster rows without a student number use the email as the username, which can exceed 20 chars
  "ALTER TABLE students MODIFY COLUMN student_id VARCHAR(100)",
  "ALTER TABLE teachers MODIFY COLUMN teacher_id VARCHAR(100)",
  // 修課身分（student / external / auditor / dropped）；initDB 也會加，這裡確保沒跑 initDB 的資料庫也有
  "ALTER TABLE enrollments ADD COLUMN role VARCHAR(50) DEFAULT 'student'",
  // 退選時間：退選只改身分、不刪資料，重新加入時清空
  "ALTER TABLE enrollments ADD COLUMN withdrawn_at DATETIME NULL",
  // an earlier revision tracked withdrawals in enrollments.status; fold it into role, then drop it
  "UPDATE enrollments SET role = 'dropped' WHERE status = 'withdrawn'",
  "ALTER TABLE enrollments DROP COLUMN status",
  // 助教從帳號身分改為課程身分：原本的助教帳號變回學生帳號，選課紀錄不動；
  // 要當哪一門課的助教，由授課老師或管理員在該課的學生名冊勾選
  "UPDATE accounts SET role = 'student' WHERE role = 'ta'",
  "ALTER TABLE accounts ADD COLUMN email VARCHAR(100) NULL",
  // 忘記密碼：驗證碼累計輸錯次數；達上限時寫入 reset_locked_at，需由老師／助教／管理員解鎖
  "ALTER TABLE accounts ADD COLUMN reset_failed_attempts INT NOT NULL DEFAULT 0",
  "ALTER TABLE accounts ADD COLUMN reset_locked_at DATETIME NULL",
  // 忘記密碼驗證信寄送紀錄，用來限制寄送頻率（間隔與每日上限）
  `CREATE TABLE IF NOT EXISTS password_reset_email_log (
    id INT AUTO_INCREMENT PRIMARY KEY,
    account_id INT NOT NULL,
    sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_reset_email_log_account (account_id, sent_at),
    CONSTRAINT fk_reset_email_log_account
      FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
  )`,
  // notifications：站內通知（公告、作業、測驗、討論）
  `CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    student_id INT NOT NULL,
    course_id INT NOT NULL,
    type VARCHAR(30) NOT NULL,
    ref_id VARCHAR(64) NULL,
    title VARCHAR(255) NOT NULL,
    message TEXT,
    is_read BOOLEAN NOT NULL DEFAULT FALSE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_notif_student (student_id, is_read, created_at),
    INDEX idx_notif_ref (type, ref_id)
  )`,
  // 舊資料庫的 ref_id 是 INT，放寬成字串以支援測驗 UUID，既有數字會原樣保留
  "ALTER TABLE notifications MODIFY COLUMN ref_id VARCHAR(64) NULL",
  // 老師批改通知：student_id 改為可空，既有學生通知列不受影響
  "ALTER TABLE notifications MODIFY COLUMN student_id INT NULL",
  "ALTER TABLE notifications ADD COLUMN teacher_id INT NULL",
  "ALTER TABLE notifications ADD INDEX idx_notif_teacher (teacher_id, is_read, created_at)",
  // 作業截止後只通知老師一次；NULL 代表尚未通知
  "ALTER TABLE homeworks ADD COLUMN grade_notified_at DATETIME NULL",
  // 老師勾選「允許補交」後，截止後仍可繳交，繳交時間晚於截止即標示遲交
  "ALTER TABLE homeworks ADD COLUMN allow_late_submission TINYINT(1) NOT NULL DEFAULT 0",
  // 學生每題各自的檔案，避免新上傳蓋掉其他題
  "ALTER TABLE homework_submissions ADD COLUMN files_json LONGTEXT NULL",
  // 討論主題記錄建立者，舊資料維持 NULL
  "ALTER TABLE discussion_rooms ADD COLUMN created_by VARCHAR(64) NULL",
  // 公告實際發布者；舊公告維持 NULL，畫面仍顯示授課老師
  "ALTER TABLE announcements ADD COLUMN author_username VARCHAR(64) NULL",
  // 公告附件（圖檔、PDF），JSON 陣列 [{ file_name, file_path }]
  "ALTER TABLE announcements ADD COLUMN attachments_json TEXT NULL",
];

const IGNORABLE_CODES = new Set([
  "ER_DUP_FIELDNAME", // 欄位已存在
  "ER_NO_SUCH_TABLE", // 對應的表還沒被建立（initDB 尚未跑）
  "ER_BAD_FIELD_ERROR", // 其它衍生欄位錯誤一併忽略
  "ER_CANT_DROP_FIELD_OR_KEY",
  "ER_DUP_KEYNAME", // 索引已存在
]);

async function ensureMultipleGroupMemberships() {
  const [indexes] = await pool.execute(
    `SELECT COLUMN_NAME AS columnName
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'course_group_memberships'
       AND INDEX_NAME = 'uniq_course_group_student'
     ORDER BY SEQ_IN_INDEX`,
  );
  const columns = indexes.map((index) => index.columnName);

  if (columns.length === 2 && columns[0] === "course_id" && columns[1] === "student_id") {
    const [supportingIndexes] = await pool.execute(
      `SELECT 1
       FROM INFORMATION_SCHEMA.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE()
         AND TABLE_NAME = 'course_group_memberships'
         AND INDEX_NAME = 'idx_course_group_memberships_course'
       LIMIT 1`,
    );
    if (!supportingIndexes.length) {
      await pool.execute(
        "ALTER TABLE course_group_memberships ADD INDEX idx_course_group_memberships_course (course_id)",
      );
    }
    await pool.execute(
      "ALTER TABLE course_group_memberships DROP INDEX uniq_course_group_student",
    );
    await pool.execute(
      "ALTER TABLE course_group_memberships ADD UNIQUE KEY uniq_course_group_student (course_id, group_id, student_id)",
    );
    return;
  }

  if (!columns.length) {
    await pool.execute(
      "ALTER TABLE course_group_memberships ADD UNIQUE KEY uniq_course_group_student (course_id, group_id, student_id)",
    );
    return;
  }

  if (
    columns.length !== 3
    || columns[0] !== "course_id"
    || columns[1] !== "group_id"
    || columns[2] !== "student_id"
  ) {
    throw new Error(
      `無法遷移 course_group_memberships.uniq_course_group_student，現有欄位順序為：${columns.join(", ")}`,
    );
  }
}

async function ensureGroupSubmissionRelation() {
  const [uniqueIndexes] = await pool.execute(
    `SELECT COLUMN_NAME AS columnName, SEQ_IN_INDEX AS seqInIndex, NON_UNIQUE AS nonUnique
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'homework_submissions'
       AND INDEX_NAME = 'uniq_homework_group_submission'
     ORDER BY SEQ_IN_INDEX`,
  );
  if (!uniqueIndexes.length) {
    await pool.execute(
      "ALTER TABLE homework_submissions ADD UNIQUE KEY uniq_homework_group_submission (homework_id, group_id)",
    );
  } else if (
    uniqueIndexes.length !== 2
    || uniqueIndexes[0].columnName !== "homework_id"
    || uniqueIndexes[1].columnName !== "group_id"
    || uniqueIndexes.some((index) => Number(index.nonUnique) !== 0)
  ) {
    throw new Error(
      "無法遷移 homework_submissions.uniq_homework_group_submission：索引欄位或唯一性不符",
    );
  }

  const [constraints] = await pool.execute(
    `SELECT 1
     FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'homework_submissions'
       AND CONSTRAINT_NAME = 'fk_homework_submissions_group'
     LIMIT 1`,
  );
  if (!constraints.length) {
    await pool.execute(
      `ALTER TABLE homework_submissions
       ADD CONSTRAINT fk_homework_submissions_group
       FOREIGN KEY (group_id) REFERENCES course_groups(id) ON DELETE CASCADE`,
    );
  }
}

export async function ensureSchema() {
  for (const sql of MIGRATIONS) {
    try {
      await pool.execute(sql);
    } catch (e) {
      if (IGNORABLE_CODES.has(e?.code)) continue;
      console.warn("[ensureSchema] 略過：", sql, "原因：", e?.message || e);
      throw e;
    }
  }

  await ensureMultipleGroupMemberships();
  await ensureGroupSubmissionRelation();
  await ensureStudentAnswersUnique();
}

const ANSWER_UNIQUE_KEY = "uniq_answer_question_student";

async function hasIndex(table, indexName) {
  // Windows 上的 MySQL 會把表名存成小寫，比對時不分大小寫
  const [rows] = await pool.query(
    `SELECT 1 FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) = LOWER(?) AND INDEX_NAME = ?
     LIMIT 1`,
    [table, indexName],
  );
  return rows.length > 0;
}

/**
 * 舊資料庫沒有唯一鍵，可能已有同一位學生同一題的多筆作答。
 * 每組保留最早送出的一筆，其他筆底下的留言搬到保留的那筆，再刪掉重複的作答。
 * @returns {Promise<number>} 刪除的作答筆數
 */
async function mergeDuplicateStudentAnswers() {
  const [groups] = await pool.query(
    `SELECT questionId, studentId FROM StudentAnswers
     GROUP BY questionId, studentId
     HAVING COUNT(*) > 1`,
  );
  if (!groups.length) return 0;

  const conn = await pool.getConnection();
  let removed = 0;
  try {
    await conn.beginTransaction();
    for (const { questionId, studentId } of groups) {
      const [answers] = await conn.query(
        `SELECT id FROM StudentAnswers
         WHERE questionId = ? AND studentId = ?
         ORDER BY submitTime IS NULL, submitTime ASC, id ASC
         FOR UPDATE`,
        [questionId, studentId],
      );
      const [keepId, ...duplicateIds] = answers.map((row) => row.id);
      if (!duplicateIds.length) continue;
      // 先搬留言：AIQuizComments.answerId 是 ON DELETE CASCADE，直接刪作答會連留言一起刪掉
      await conn.query("UPDATE AIQuizComments SET answerId = ? WHERE answerId IN (?)", [keepId, duplicateIds]);
      const [result] = await conn.query("DELETE FROM StudentAnswers WHERE id IN (?)", [duplicateIds]);
      removed += result.affectedRows;
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return removed;
}

/**
 * 每位學生每題只能有一筆作答，由資料庫唯一鍵保證：同一位學生同時送出兩次時，
 * 程式裡「先查有沒有交過」的檢查擋不住，唯一鍵會讓第二次寫入失敗。
 * 只在唯一鍵還不存在時執行（伺服器開始接受請求之前）。
 */
export async function ensureStudentAnswersUnique() {
  try {
    if (await hasIndex("StudentAnswers", ANSWER_UNIQUE_KEY)) return;
    const removed = await mergeDuplicateStudentAnswers();
    if (removed > 0) {
      console.warn(
        `[ensureSchema] StudentAnswers：刪除 ${removed} 筆重複作答（每位學生每題保留最早送出的一筆，留言已搬到保留的作答下）`,
      );
    }
    await pool.query(`ALTER TABLE StudentAnswers ADD UNIQUE KEY ${ANSWER_UNIQUE_KEY} (questionId, studentId)`);
  } catch (e) {
    if (e?.code === "ER_NO_SUCH_TABLE" || e?.code === "ER_DUP_KEYNAME") return;
    console.warn("[ensureSchema] StudentAnswers 唯一鍵建立失敗，下次啟動會再試：", e?.message || e);
  }
}
