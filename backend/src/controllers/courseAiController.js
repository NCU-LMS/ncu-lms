import { CourseAiService } from "../services/courseAiService.js";
import { CourseAiModel } from "../models/courseAiModel.js";
import { CourseMcpModel } from "../models/courseMcpModel.js";

function assertOwnStudentRecord(req, studentCode) {
  if (!studentCode || studentCode !== req.user.username) {
    return false;
  }
  return true;
}

function resolveCourseCode(req) {
  const paramCode = req.params?.courseCode?.trim();
  const bodyCode = req.body?.courseCode?.trim();
  if (paramCode && bodyCode && paramCode !== bodyCode) {
    const err = new Error("課程代碼不符，拒絕存取");
    err.status = 403;
    throw err;
  }
  return paramCode || bodyCode || "";
}

function handleCourseAiError(res, error, fallbackMessage) {
  const status = error?.status;
  if (status && status >= 400 && status < 600) {
    return res.status(status).json({ message: error.message || fallbackMessage });
  }
  if (error?.message?.includes("OPENAI_API_KEY")) {
    return res.status(503).json({ message: "尚未設定 OpenAI 金鑰" });
  }
  console.error("[course-ai]", error);
  return res.status(500).json({ message: fallbackMessage });
}

export const CourseAiController = {
  async askAi(req, res) {
    try {
      const courseCode = resolveCourseCode(req);
      const studentCode = req.body?.studentCode?.trim() || req.user.username;
      const userMessage = typeof req.body?.userMessage === "string" ? req.body.userMessage.trim() : "";

      if (!assertOwnStudentRecord(req, studentCode)) {
        return res.status(403).json({ message: "權限不足" });
      }
      if (!courseCode) {
        return res.status(400).json({ message: "缺少課程代碼" });
      }
      if (!userMessage) {
        return res.status(400).json({ message: "請輸入問題內容" });
      }

      const { reply, usedTools } = await CourseAiService.askAssistant(
        courseCode,
        studentCode,
        userMessage,
      );
      res.json({ reply, usedTools });
    } catch (error) {
      handleCourseAiError(res, error, "回覆失敗");
    }
  },

  async remindHomework(req, res) {
    try {
      const courseCode = resolveCourseCode(req);
      const studentCode = req.body?.studentCode?.trim() || req.user.username;

      if (!assertOwnStudentRecord(req, studentCode)) {
        return res.status(403).json({ message: "權限不足" });
      }
      if (!courseCode) {
        return res.status(400).json({ message: "缺少課程代碼" });
      }

      const reply = await CourseAiService.remindHomework(courseCode, studentCode);
      res.json({ reply });
    } catch (error) {
      handleCourseAiError(res, error, "提醒失敗");
    }
  },

  async getHistory(req, res) {
    try {
      const courseCode = req.params.courseCode?.trim();
      const studentCode = req.params.studentCode?.trim();
      if (!assertOwnStudentRecord(req, studentCode)) {
        return res.status(403).json({ message: "權限不足" });
      }

      const { course, student } = await CourseMcpModel.findCourseAndStudent(courseCode, studentCode);
      if (!course || !student) {
        return res.status(404).json({ message: "資料不存在" });
      }

      const enrollmentRole = await CourseMcpModel.getActiveEnrollmentRole(course.id, student.id);
      if (!enrollmentRole) {
        return res.status(403).json({ message: "權限不足" });
      }

      const chats = await CourseAiModel.getChatHistory(course.id, student.id, 20);
      res.json({ chats });
    } catch (error) {
      handleCourseAiError(res, error, "讀取紀錄失敗");
    }
  },
};
