import { pool } from "../src/config/db.js";

const initDB = async () => {
  console.log("開始進行資料庫檢查與初始化...");

  try {
    // 1. 帳號表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS accounts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(50) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        email VARCHAR(100),
        role VARCHAR(20) NOT NULL,
        must_change_password TINYINT(1) NOT NULL DEFAULT 0,
        avatar_url VARCHAR(500) NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    const accountColumnMigrations = [
      "ALTER TABLE accounts ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0",
      "ALTER TABLE accounts ADD COLUMN avatar_url VARCHAR(500) NULL",
      "ALTER TABLE accounts ADD COLUMN email VARCHAR(100) NULL",
    ];
    for (const sql of accountColumnMigrations) {
      try {
        await pool.execute(sql);
      } catch (e) {
        if (e.code !== "ER_DUP_FIELDNAME") throw e;
      }
    }

    await pool.execute(`
        CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id INT AUTO_INCREMENT PRIMARY KEY,
        account_id INT NOT NULL,
        token_hash CHAR(64) NOT NULL,
        expires_at DATETIME NOT NULL,
        used_at DATETIME NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_reset_token (token_hash),
        INDEX idx_reset_account (account_id),
        CONSTRAINT fk_pwd_reset_account FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE
        )
    `);

    // 2. 學生表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS students (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(50) NOT NULL,
        student_id VARCHAR(100) UNIQUE NOT NULL
        )
    `);

    // 3. 老師表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS teachers (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(50) NOT NULL,
        teacher_id VARCHAR(100) UNIQUE NOT NULL
        )
    `);

    // 3.5 系統管理員表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS admins (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        admin_id VARCHAR(50) UNIQUE NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 4. 課程主表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS courses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_name VARCHAR(100) NOT NULL,
        course_code VARCHAR(50) UNIQUE NOT NULL,
        description TEXT,
        academic_year VARCHAR(20),
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 5. 老師與課程關聯表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS teacher_courses (
        id INT AUTO_INCREMENT PRIMARY KEY,
        teacher_id INT NOT NULL,
        course_id INT NOT NULL
        )
    `);

    // 6. 學生選課表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS enrollments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        student_id INT NOT NULL,
        course_id INT NOT NULL,
        role VARCHAR(50) DEFAULT 'student',
        withdrawn_at DATETIME NULL
        )
    `);

    // 7. 公告表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS announcements (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        teacher_id INT NOT NULL,
        title VARCHAR(255) NOT NULL,
        content TEXT,
        is_pinned BOOLEAN DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    // 8. 公告已讀紀錄表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS announcement_reads (
        id INT AUTO_INCREMENT PRIMARY KEY,
        student_id INT NOT NULL,
        announcement_id INT NOT NULL,
        UNIQUE KEY uniq_student_announcement (student_id, announcement_id)
        )
    `);

    // 8-1. 站內通知表（目前用於課程公告發布通知）
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS notifications (
        id INT AUTO_INCREMENT PRIMARY KEY,
        student_id INT NULL,
        teacher_id INT NULL,
        course_id INT NOT NULL,
        type VARCHAR(30) NOT NULL,
        ref_id VARCHAR(64) NULL,
        title VARCHAR(255) NOT NULL,
        message TEXT,
        is_read BOOLEAN NOT NULL DEFAULT FALSE,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_notif_student (student_id, is_read, created_at),
        INDEX idx_notif_teacher (teacher_id, is_read, created_at),
        INDEX idx_notif_ref (type, ref_id)
        )
    `);

    // 9. 作業主表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS homeworks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id VARCHAR(50),
        title VARCHAR(255),
        description TEXT,
        deadline DATETIME,
        grade_notified_at DATETIME NULL,
        allow_late_submission TINYINT(1) NOT NULL DEFAULT 0
        )
    `);

    // 10. 作業題目表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS homework_questions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        homework_id INT,
        question_order INT,
        title VARCHAR(255),
        description TEXT,
        answer_format VARCHAR(50),
        discussion_prompt TEXT,
        has_attachment BOOLEAN DEFAULT FALSE,
        file_name VARCHAR(255),
        file_path VARCHAR(255)
        )
    `);

    // 11. 作業繳交紀錄表
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS homework_submissions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        homework_id INT,
        student_id VARCHAR(128),
        answer_text TEXT,
        file_name VARCHAR(255),
        file_path VARCHAR(255),
        score VARCHAR(10),
        feedback TEXT,
        is_submitted TINYINT(1) NOT NULL DEFAULT 1,
        files_json LONGTEXT NULL,
        submitted_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        graded_at DATETIME NULL,
        UNIQUE KEY uniq_hw_student (homework_id, student_id)
        )
    `);

    // 12. 討論區
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS discussion_rooms (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        room_name VARCHAR(100),
        title VARCHAR(200),
        created_by VARCHAR(64) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
        )
    `);

    // 13. 討論區留言
    await pool.execute(`
    CREATE TABLE IF NOT EXISTS threads (
        id INT AUTO_INCREMENT PRIMARY KEY,
        room_id INT NOT NULL,
        student_id VARCHAR(50) NOT NULL,
        content TEXT NOT NULL,
        parent_thread_id INT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (room_id) REFERENCES discussion_rooms(id) ON DELETE CASCADE,
        FOREIGN KEY (parent_thread_id) REFERENCES threads(id) ON DELETE CASCADE
    )
    `);

    // 14. 新增課程AI聊天
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS ai_chat_messages (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        student_id INT NOT NULL,
        role ENUM('user', 'assistant') NOT NULL,
        message TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,

        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
        FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
    )
    `);

    // 15. 建立課程AI_Prompts
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS course_ai_prompts (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id INT NOT NULL,
        chat_prompt TEXT NOT NULL,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
        )
    `)

    await pool.execute(`
        CREATE TABLE IF NOT EXISTS homework_submission_histories (
        id INT AUTO_INCREMENT PRIMARY KEY,
        submission_id INT NOT NULL,
        event_type VARCHAR(32) NOT NULL,
        payload_json LONGTEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (submission_id) REFERENCES homework_submissions(id) ON DELETE CASCADE
        )
    `);

    await pool.execute(`
        CREATE TABLE IF NOT EXISTS course_materials (
        id INT AUTO_INCREMENT PRIMARY KEY,
        course_id VARCHAR(50) NOT NULL,
        uploader_id VARCHAR(64),
        file_name VARCHAR(255) NOT NULL,
        file_path VARCHAR(255) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    //aiquizzes (測驗主表)
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS AIQuizzes (
            id VARCHAR(50) PRIMARY KEY,
            courseId VARCHAR(50) NOT NULL,
            teacherId VARCHAR(50) NOT NULL,
            title VARCHAR(255) NOT NULL,
            sourceFile VARCHAR(255),
            deadline DATETIME,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    //aiquestions (題目表)
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS AIQuestions (
            id VARCHAR(50) PRIMARY KEY,
            quizId VARCHAR(50) NOT NULL,
            questionText TEXT NOT NULL,
            discussionPrompt TEXT,
            FOREIGN KEY (quizId) REFERENCES AIQuizzes(id) ON DELETE CASCADE
        )
    `);

    //student_answers (學生作答表)
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS StudentAnswers (
            id VARCHAR(50) PRIMARY KEY,
            questionId VARCHAR(50) NOT NULL,
            studentId VARCHAR(50) NOT NULL,
            studentName VARCHAR(100) NOT NULL,
            answerText TEXT NOT NULL,
            submitTime DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (questionId) REFERENCES AIQuestions(id) ON DELETE CASCADE
        )
    `);

    // AIQuizComments (AI測驗作答留言表)
    await pool.execute(`
        CREATE TABLE IF NOT EXISTS AIQuizComments (
            id VARCHAR(50) PRIMARY KEY,
            answerId VARCHAR(50) NOT NULL,
            parentId VARCHAR(50) DEFAULT NULL,
            userId VARCHAR(50) NOT NULL,
            userName VARCHAR(100) NOT NULL,
            role VARCHAR(20) NOT NULL,
            content TEXT NOT NULL,
            createdAt DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (answerId) REFERENCES StudentAnswers(id) ON DELETE CASCADE,
            FOREIGN KEY (parentId) REFERENCES AIQuizComments(id) ON DELETE CASCADE
        )
    `);
    try {
        await pool.execute("ALTER TABLE notifications MODIFY COLUMN ref_id VARCHAR(64) NULL");
    } catch (e) { /* 表尚未建立或欄位已是字串就忽略 */ }
    try {
        await pool.execute("ALTER TABLE notifications MODIFY COLUMN student_id INT NULL");
    } catch (e) { /* 已可為 NULL 就忽略 */ }
    try {
        await pool.execute("ALTER TABLE notifications ADD COLUMN teacher_id INT NULL");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE notifications ADD INDEX idx_notif_teacher (teacher_id, is_read, created_at)");
    } catch (e) { /* 索引已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE homeworks ADD COLUMN grade_notified_at DATETIME NULL");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE homework_submissions ADD COLUMN files_json LONGTEXT NULL");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE discussion_rooms ADD COLUMN created_by VARCHAR(64) NULL");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE courses ADD COLUMN description TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE homework_submissions ADD COLUMN graded_details TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE homework_submissions ADD COLUMN is_submitted TINYINT(1) NOT NULL DEFAULT 1");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE courses ADD COLUMN academic_year VARCHAR(20)");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE courses ADD COLUMN academic_year VARCHAR(20)");
    } catch (e) { /* 欄位已存在就忽略 */ }

    //討論區內容
    try {
        await pool.execute("ALTER TABLE discussion_rooms ADD COLUMN content TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE discussion_rooms ADD COLUMN ai_prompt TEXT;");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE discussion_rooms ADD COLUMN file_path VARCHAR(255) DEFAULT NULL;");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE homework_questions ADD COLUMN ai_prompt TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute("ALTER TABLE homework_questions ADD COLUMN discussion_prompt TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE homeworks ADD COLUMN attachments_json TEXT");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute("ALTER TABLE announcements ADD COLUMN attachments_json TEXT NULL");
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN send_announcements BOOLEAN NOT NULL DEFAULT FALSE
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }

    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN send_assignments BOOLEAN NOT NULL DEFAULT FALSE
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN send_student_info BOOLEAN NOT NULL DEFAULT FALSE
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN send_grades BOOLEAN NOT NULL DEFAULT FALSE
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN discussion_prompt TEXT NOT NULL
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute(`
        ALTER TABLE course_ai_prompts
        ADD COLUMN grading_prompt TEXT NOT NULL
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try {
        await pool.execute(`
        ALTER TABLE StudentAnswers
        ADD COLUMN aiFeedback TEXT NOT NULL
        `)
    } catch (e) { /* 欄位已存在就忽略 */ }
    try{
        await pool.execute("ALTER TABLE enrollments ADD COLUMN role VARCHAR(50) DEFAULT 'student'");
    } catch (e) { /* 欄位已存在就忽略 */ }

    // 子題標題上限 255 → 512 字（老師常把整段題目貼進標題）；MODIFY 可重複執行
    try {
        await pool.execute("ALTER TABLE homework_questions MODIFY COLUMN title VARCHAR(512)");
    } catch (e) {
        console.error("homework_questions.title 放寬失敗：", e.message);
    }

    // NL-36：AI 上雲去識別化設定（單一活動同學去識別化開關與各區塊敏感資料旗標）
    const nl36Migrations = [
        "ALTER TABLE homeworks ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE homeworks ADD COLUMN deidentify_classmates TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE homework_submissions ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE announcements ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE discussion_rooms ADD COLUMN file_contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE discussion_rooms ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE discussion_rooms ADD COLUMN deidentify_classmates TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE threads ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE course_group_discussion_posts ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE course_materials ADD COLUMN contains_sensitive_data TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE AIQuizzes ADD COLUMN sourceFileContainsSensitiveData TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE AIQuizzes ADD COLUMN deidentifyClassmates TINYINT(1) NOT NULL DEFAULT 0",
        "ALTER TABLE StudentAnswers ADD COLUMN containsSensitiveData TINYINT(1) NOT NULL DEFAULT 0",
    ];
    for (const sql of nl36Migrations) {
        try {
            await pool.execute(sql);
        } catch (e) { /* 欄位已存在就忽略 */ }
    }

    console.log("資料庫檢查與初始化完成");
  } catch (error) {
    console.error("資料庫初始化過程中發生錯誤：", error);
  } finally {
    // 執行完畢後關閉連線池並結束 Process
    await pool.end();
    process.exit(0);
  }
};

initDB();