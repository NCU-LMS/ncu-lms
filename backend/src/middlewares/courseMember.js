import { pool } from "../config/db.js";

async function teachesCourse(username, courseCode) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM teacher_courses tc
     JOIN teachers t ON t.id = tc.teacher_id
     JOIN courses c ON c.id = tc.course_id
     WHERE t.teacher_id = ? AND c.course_code = ?
     LIMIT 1`,
    [username, courseCode],
  );
  return rows.length > 0;
}

async function enrolledInCourse(username, courseCode) {
  const [rows] = await pool.execute(
    `SELECT 1 FROM enrollments e
     JOIN students s ON s.id = e.student_id
     JOIN courses c ON c.id = e.course_id
     WHERE s.student_id = ? AND c.course_code = ?
       AND COALESCE(e.role, 'student') <> 'dropped'
     LIMIT 1`,
    [username, courseCode],
  );
  return rows.length > 0;
}

export async function isCourseMember(user, courseCode) {
  if (!user?.role || !courseCode) return false;
  if (user.role === "admin") return true;
  if (user.role === "teacher") return teachesCourse(user.username, courseCode);
  // 學生與助教（助教帳號本身是學生，在 enrollments 的 role = 'ta'）
  return enrolledInCourse(user.username, courseCode);
}

/**
 * 只讓這門課的成員通過：授課老師、修課中的學生／助教（不含已退選），以及管理員。
 * 須放在 authMiddleware 之後；課程代碼從 req.params[paramName] 取得。
 */
export function requireCourseMember(paramName = "courseId") {
  return async (req, res, next) => {
    try {
      if (!req.user?.role) return res.status(401).json({ message: "未登入" });
      if (!(await isCourseMember(req.user, req.params[paramName]))) {
        return res.status(403).json({ message: "尚未加入此課程" });
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}
