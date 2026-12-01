import fs from 'node:fs/promises';
import { AIQuizService } from '../services/AiQuizService.js';

const MAX_GENERATED_QUESTIONS = 20;

/** 4xx 錯誤回傳原訊息；其餘一律回通用訊息，不把內部錯誤細節送到前端 */
function sendError(res, error, fallback) {
    const status = Number(error?.status);
    if (status >= 400 && status < 500) {
        return res.status(status).json({ message: error.message });
    }
    console.error(`[aiquiz] ${fallback}:`, error?.message || error);
    if (String(error?.message || '').includes('OPENAI_API_KEY')) {
        return res.status(503).json({ message: '尚未設定 OpenAI 金鑰' });
    }
    return res.status(500).json({ message: fallback });
}

async function removeUpload(file) {
    if (!file?.path) return;
    try {
        await fs.unlink(file.path);
    } catch (error) {
        if (error?.code !== 'ENOENT') console.warn('[aiquiz] 刪除暫存檔失敗', error?.message || error);
    }
}

// 身分（帳號、名稱、角色）一律取自 req.user，請求內容裡的 studentId / teacherId / role 等欄位都不採用
export const AIQuizController = {
    // [POST] 讓 AI 閱讀 PDF 並出題（PDF 只用來出題，讀完就刪掉）
    async generateAIQuestions(req, res) {
        const file = req.file;
        try {
            if (!file) {
                return res.status(400).json({ message: '請上傳 PDF 檔案' });
            }
            const requested = parseInt(req.body.questionCount, 10) || 3;
            const questionCount = Math.min(Math.max(requested, 1), MAX_GENERATED_QUESTIONS);

            const questions = await AIQuizService.generateQuestionsFromPdf(file.path, questionCount);
            res.status(200).json({ questions });
        } catch (error) {
            sendError(res, error, 'AI 出題失敗');
        } finally {
            await removeUpload(file);
        }
    },

    // [POST] 教師發布測驗
    async createQuiz(req, res) {
        const file = req.file;
        try {
            let questions;
            try {
                questions = JSON.parse(req.body.questions ?? '');
            } catch {
                await removeUpload(file);
                return res.status(400).json({ message: '題目格式不正確' });
            }

            const result = await AIQuizService.createQuiz(req.params.courseId, req.user, {
                title: req.body.title,
                deadline: req.body.deadline,
                questions,
                sourceFile: file ? `/uploads/${file.filename}` : null,
            });
            res.status(201).json({ message: '測驗建立成功', data: result });
        } catch (error) {
            await removeUpload(file);
            sendError(res, error, '發布測驗失敗');
        }
    },

    // [GET] 取得測驗列表
    async getQuizzes(req, res) {
        try {
            const quizzes = await AIQuizService.getQuizList(req.params.courseId);
            res.status(200).json(quizzes);
        } catch (error) {
            sendError(res, error, '取得測驗列表失敗');
        }
    },

    // [GET] 取得單一測驗詳情與題目
    async getQuizDetail(req, res) {
        try {
            const quiz = await AIQuizService.getQuizDetail(req.params.quizId, req.params.courseId, req.user);
            res.status(200).json(quiz);
        } catch (error) {
            sendError(res, error, '取得測驗失敗');
        }
    },

    // [POST] 學生提交答案（answers 是 { questionId: answerText }）
    async submitAnswers(req, res) {
        try {
            await AIQuizService.submitStudentAnswers(
                req.params.quizId,
                req.params.courseId,
                req.user,
                req.body?.answers,
            );
            res.status(200).json({ message: '答案提交成功' });
        } catch (error) {
            sendError(res, error, '提交答案失敗');
        }
    },

    // [DELETE] 刪除測驗
    async deleteQuiz(req, res) {
        try {
            await AIQuizService.deleteQuiz(req.params.quizId, req.params.courseId);
            res.status(200).json({ message: '刪除成功' });
        } catch (error) {
            sendError(res, error, '刪除測驗失敗');
        }
    },

    // [POST] 對作答留言
    async postComment(req, res) {
        try {
            await AIQuizService.addComment(req.params.courseId, req.params.answerId, req.user, {
                content: req.body?.content,
                parentId: req.body?.parentId,
            });
            res.status(201).json({ message: '留言成功' });
        } catch (error) {
            sendError(res, error, '留言失敗');
        }
    },
};
