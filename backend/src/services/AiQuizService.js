import { AIQuizModel } from '../models/AiQuizModel.js';
import { AuthModel } from '../models/authModel.js';
import { OpenAiHelper } from '../utils/openaiHelper.js';
import { PdfHelper } from '../utils/pdfHelper.js';
import { v4 as uuidv4 } from 'uuid';
import { NotificationService, previewText } from './notificationService.js';

const MAX_TITLE_LENGTH = 255;
const MAX_QUESTIONS = 50;
const MAX_ANSWER_LENGTH = 10000;
const MAX_COMMENT_LENGTH = 2000;

function httpError(status, message) {
    const error = new Error(message);
    error.status = status;
    return error;
}

function parseDeadline(value) {
    if (value == null || value === '') return null;
    const date = value instanceof Date ? value : new Date(String(value).replace(' ', 'T'));
    return Number.isNaN(date.getTime()) ? undefined : date;
}

/** 顯示名稱一律由後端查資料庫，不採用前端傳來的名字 */
async function displayNameFor(username, role) {
    let profile;
    if (role === 'teacher') profile = await AuthModel.getTeacherById(username);
    else if (role === 'admin') profile = await AuthModel.getAdminById(username);
    else profile = await AuthModel.getStudentById(username); // 學生與助教
    return profile?.name || username;
}

/** 讀取測驗，並確認它屬於網址上的課程；不屬於就當作不存在 */
async function loadQuizInCourse(quizId, courseCode) {
    const quiz = await AIQuizModel.getQuizById(quizId);
    if (!quiz || String(quiz.courseId) !== String(courseCode)) {
        throw httpError(404, '找不到該測驗');
    }
    return quiz;
}

function normalizeQuestions(questions) {
    if (!Array.isArray(questions) || questions.length === 0) {
        throw httpError(400, '請至少新增一道題目');
    }
    if (questions.length > MAX_QUESTIONS) {
        throw httpError(400, `題目不可超過 ${MAX_QUESTIONS} 題`);
    }
    return questions.map((q) => {
        const questionText = typeof q?.questionText === 'string' ? q.questionText.trim() : '';
        if (!questionText) throw httpError(400, '每道題目都必須填寫題目內容');
        return {
            questionText,
            discussionPrompt: typeof q?.discussionPrompt === 'string' ? q.discussionPrompt : '',
        };
    });
}

export const AIQuizService = {
    /**
     * 解析 PDF 並透過 OpenAI 產生測驗題目
     */
    async generateQuestionsFromPdf(filePath, count) {
        // 1. 擷取 PDF 文字
        const pdfText = await PdfHelper.extractText(filePath, 20);

        if (!pdfText || pdfText.trim() === '') {
            throw httpError(400, '無法從 PDF 擷取到文字，請確認檔案內容');
        }

        // 2. 組裝給 OpenAI 的 Prompt
        const prompt = `
            你是一個專業的教育助理。請閱讀以下教材內容，並為學生出 ${count} 道簡答思考題。
            請以 JSON 格式回傳，必須嚴格符合以下結構：
            {
              "questions": [
                {
                  "questionText": "題目內容...",
                  "discussionPrompt": "請填寫適合此題 AI 回饋設定，包含對學生回覆的評判標準與引導方式"
                }
              ]
            }

            教材內容：
            ${pdfText}
        `;

        // 3. 呼叫 OpenAI API
        const responseText = await OpenAiHelper.chat([
            { role: "system", content: "你是一個嚴格輸出 JSON 格式的教育 API。" },
            { role: "user", content: prompt }
        ], { jsonMode: true });

        // 4. 解析結果並回傳
        const result = JSON.parse(responseText);
        return result.questions;
    },

    /**
     * 建立新測驗；建立者固定是登入中的使用者
     */
    async createQuiz(courseCode, user, { title, deadline, questions, sourceFile }) {
        const normalizedTitle = typeof title === 'string' ? title.trim() : '';
        if (!normalizedTitle || normalizedTitle.length > MAX_TITLE_LENGTH) {
            throw httpError(400, `測驗標題需為 1 至 ${MAX_TITLE_LENGTH} 個字`);
        }
        const parsedDeadline = parseDeadline(deadline);
        if (parsedDeadline === undefined) throw httpError(400, '截止時間格式不正確');

        const quizData = {
            courseId: courseCode,
            teacherId: user.username,
            title: normalizedTitle,
            deadline: parsedDeadline ? deadline : null,
            sourceFile,
        };
        const result = await AIQuizModel.createQuizWithQuestions(quizData, normalizeQuestions(questions));

        try {
            await NotificationService.notifyByCourseCode({
                courseCode,
                type: 'quiz',
                refId: result.quizId,
                headline: `新測驗：${normalizedTitle}`,
                message: '',
                excludeUsername: user.username,
                linkPath: `/course/${courseCode}/aiquiz/${result.quizId}`,
            });
        } catch (notifyError) {
            console.error('[notify] 測驗通知失敗', notifyError?.message || notifyError);
        }
        return result;
    },

    /**
     * 取得課程的測驗列表
     */
    async getQuizList(courseCode) {
        return await AIQuizModel.getQuizzesByCourse(courseCode);
    },

    /**
     * 取得測驗詳情。身分一律取自登入 token：
     * 老師／助教看得到全班作答；學生只看得到自己的作答，交卷後才看得到同儕作答
     */
    async getQuizDetail(quizId, courseCode, user) {
        const quiz = await loadQuizInCourse(quizId, courseCode);
        const isStaff = user.role === 'teacher' || user.role === 'ta';

        const myAnswers = await AIQuizModel.getStudentAnswersForQuiz(quizId, user.username);
        const myAnswerMap = Object.fromEntries(myAnswers.map(a => [a.questionId, a]));

        const processAnswers = async (answers) => {
            for (let ans of answers) {
                // 抓取該答案下的所有留言，轉換成巢狀結構 (樹狀)
                const rawComments = await AIQuizModel.getCommentsByAnswer(ans.id);
                ans.comments = this.buildCommentTree(rawComments);
            }
            return answers;
        };

        for (let q of quiz.questions) {
            q.myAnswer = myAnswerMap[q.id] || null;
            if (q.myAnswer) await processAnswers([q.myAnswer]);

            if (isStaff) {
                q.allAnswers = await AIQuizModel.getAllAnswersByQuestion(q.id);
                await processAnswers(q.allAnswers);
            } else if (q.myAnswer) {
                q.peerAnswers = await AIQuizModel.getPeerAnswers(q.id, user.username);
                await processAnswers(q.peerAnswers);
            }
        }
        return quiz;
    },

    /**
     * 學生提交測驗答案：每份測驗只能交一次，截止後不能交。
     * 先產生全部 AI 評論再一起寫入，中途失敗不會留下半份作答，學生可以重新提交。
     */
    async submitStudentAnswers(quizId, courseCode, user, answers) {
        const quiz = await loadQuizInCourse(quizId, courseCode);

        const deadline = parseDeadline(quiz.deadline);
        if (deadline && Date.now() > deadline.getTime()) {
            throw httpError(400, '已超過作答截止時間，無法提交');
        }
        if (!answers || typeof answers !== 'object' || Array.isArray(answers)) {
            throw httpError(400, '作答格式不正確');
        }

        // 提前檢查只是為了不白白呼叫 AI；同時送出兩次時，真正擋下重複的是 StudentAnswers 的唯一鍵（見下方寫入）
        const existing = await AIQuizModel.getStudentAnswersForQuiz(quizId, user.username);
        if (existing.length > 0) throw httpError(409, '你已經提交過這份測驗');

        // 只收這份測驗裡的題目，其他測驗的題目 id 一律忽略
        const entries = quiz.questions
            .map((question) => ({
                question,
                answerText: typeof answers[question.id] === 'string' ? answers[question.id].trim() : '',
            }))
            .filter((entry) => entry.answerText);

        if (entries.length === 0) throw httpError(400, '請至少回答一題');
        if (entries.some((entry) => entry.answerText.length > MAX_ANSWER_LENGTH)) {
            throw httpError(400, `每題作答不可超過 ${MAX_ANSWER_LENGTH} 個字`);
        }

        const rows = [];
        for (const { question, answerText } of entries) {
            const discussionPrompt = question.discussionPrompt || "請對學生的回答給予一般性回饋。";
            const aiFeedback = await OpenAiHelper.chat([
                {
                    role: "system",
                    content: `你是一位教學助教。請根據老師提供的【引導設定】來回覆學生的回答。
                             老師的引導設定為：${discussionPrompt}`
                },
                { role: "user", content: `學生的回答是：${answerText}\n\n請根據上述設定給予學生回饋。` }
            ]);
            rows.push({ questionId: question.id, answerText, aiFeedback });
        }

        const studentName = await displayNameFor(user.username, user.role);
        try {
            await AIQuizModel.saveStudentAnswers(user.username, studentName, rows);
        } catch (error) {
            if (error?.code === 'ER_DUP_ENTRY' || error?.errno === 1062) {
                throw httpError(409, '你已經提交過這份測驗');
            }
            throw error;
        }
        return true;
    },

    /**
     * 刪除測驗（只能刪自己這門課的）
     */
    async deleteQuiz(quizId, courseCode) {
        await loadQuizInCourse(quizId, courseCode);
        return await AIQuizModel.deleteQuiz(quizId);
    },

    // 輔助方法：建立留言樹
    buildCommentTree(comments) {
        const map = {};
        const tree = [];
        comments.forEach(c => {
            map[c.id] = { ...c, children: [] };
        });
        comments.forEach(c => {
            if (c.parentId && map[c.parentId]) {
                map[c.parentId].children.push(map[c.id]);
            } else {
                tree.push(map[c.id]);
            }
        });
        return tree;
    },

    /**
     * 對某份作答留言。留言者的帳號、名稱與身分都由後端決定。
     * 學生要先回答過同一題才看得到同儕作答，所以也要先作答才能留言。
     */
    async addComment(courseCode, answerId, user, { content, parentId }) {
        const text = typeof content === 'string' ? content.trim() : '';
        if (!text) throw httpError(400, '留言內容不能為空');
        if (text.length > MAX_COMMENT_LENGTH) {
            throw httpError(400, `留言不可超過 ${MAX_COMMENT_LENGTH} 個字`);
        }

        const ctx = await AIQuizModel.getCourseContextByAnswerId(answerId);
        if (!ctx || String(ctx.courseCode) !== String(courseCode)) {
            throw httpError(404, '找不到該作答');
        }

        if (user.role === 'student') {
            const mine = await AIQuizModel.getStudentAnswersForQuiz(ctx.quizId, user.username);
            if (!mine.some((answer) => answer.questionId === ctx.questionId)) {
                throw httpError(403, '請先作答這一題才能留言');
            }
        }

        if (parentId) {
            const parent = await AIQuizModel.getCommentById(parentId);
            if (!parent || parent.answerId !== answerId) {
                throw httpError(400, '找不到要回覆的留言');
            }
        }

        const data = {
            id: uuidv4(),
            answerId,
            parentId: parentId || null,
            userId: user.username,
            userName: await displayNameFor(user.username, user.role),
            role: user.role,
            content: text,
        };
        const commentId = await AIQuizModel.saveComment(data);
        try {
            await NotificationService.notifyByCourseCode({
                courseCode: ctx.courseCode,
                type: 'quiz_comment',
                refId: ctx.quizId,
                headline: `測驗新留言：${ctx.quizTitle}`,
                message: previewText(data.content),
                excludeUsername: data.userId,
                linkPath: `/course/${ctx.courseCode}/aiquiz/${ctx.quizId}`,
            });
        } catch (notifyError) {
            console.error('[notify] 測驗留言通知失敗', notifyError?.message || notifyError);
        }
        return commentId;
    }
};
