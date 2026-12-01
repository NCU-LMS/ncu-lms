import express from "express";
import { uploadPdf } from "../middlewares/upload.js";
import { requireRole } from "../middlewares/requireRole.js";
import { requireCourseMember } from "../middlewares/courseMember.js";
import { AIQuizController } from "../controllers/AiQuizController.js";

const router = express.Router({ mergeParams: true });

// 路由前綴已經是: /api/courses/:courseId/aiquizzes（courseId 是課程代碼）
// courseRoutes 的 router.param 已依課程把該課助教的身分換成 "ta"

// 先確認是這門課的成員，再檢查身分，最後才接收上傳檔案，被拒絕的請求不會把檔案寫進磁碟
router.use(requireCourseMember("courseId"));

const staff = requireRole("teacher", "ta");
// 助教在自己帶的課是工作人員，不作答
const studentSide = requireRole("student");
const participants = requireRole("student", "ta", "teacher");

// 1. AI 輔助閱讀與出題 (純生成不存DB)
router.post("/generate", staff, uploadPdf.single("homework_files"), AIQuizController.generateAIQuestions);

// 2. 教師發布/建立測驗
router.post("/", staff, uploadPdf.single("homework_files"), AIQuizController.createQuiz);

// 3. 取得該課程的測驗列表
router.get("/", AIQuizController.getQuizzes);

// 4. 取得單一測驗詳情與題目 (教師檢視或學生作答/觀摩)
router.get("/:quizId", AIQuizController.getQuizDetail);

// 5. 學生提交答案
router.post("/:quizId/answers", studentSide, AIQuizController.submitAnswers);

// 6. 教師刪除測驗
router.delete("/:quizId", staff, AIQuizController.deleteQuiz);

// 7. 對某份作答留言
router.post("/answers/:answerId/comments", participants, AIQuizController.postComment);

export default router;
