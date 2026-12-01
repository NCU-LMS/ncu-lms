# 模組：AI 測驗（AI Quiz）

> 所屬文件：[overview.md](../overview.md) ・ [database.md](../database.md) ・ [process-issues.md](../process-issues.md)
> 其他模組：[auth](auth.md) ・ [course](course.md) ・ [announcement](announcement.md) ・ [material](material.md) ・ [discussion](discussion.md) ・ [homework](homework.md) ・ [homework-ai](homework-ai.md) ・ [course-ai](course-ai.md) ・ [shared](shared.md)
>
> 核對日期：2026-09-29。
## 這個模組做什麼

教師上傳 PDF 讓 AI 出題（純生成，不寫 DB）→ 編輯題目與「討論回饋 Prompt」→ 發布測驗；學生作答後即時取得 AI 回饋，並可看同儕作答；每筆作答下可巢狀留言討論（重用 [discussion](discussion.md) 的 `DiscussionThread.vue`）。

## 前端程式碼

- **`frontend/src/views/course/AIQuiz.vue`**：測驗列表
  - `loadQuizzes`：載入測驗列表，呼叫 `GET .../aiquizzes`
  - `deleteQuiz`：刪除測驗，呼叫 `DELETE .../aiquizzes/:id`
- **`frontend/src/views/course/AIQuizDetail.vue`**：測驗作答/檢視頁。只用 JWT 的角色決定顯示老師端或學生端；作答者、留言者身分不由前端送出
  - `transformNode`：把後端回傳的留言資料轉成 `DiscussionThread.vue` 吃的格式
  - `loadQuizData`：載入測驗題目、自己/同儕的作答、留言，呼叫 `GET .../aiquizzes/:quizId`
  - `handleCommentSubmit`：在某筆作答下送出留言，呼叫 `POST .../answers/:id/comments`
  - `submitAnswers`：送出學生作答，呼叫 `POST .../aiquizzes/:quizId/answers`
- **`frontend/src/views/course/teacher/AIQuizCreate.vue`**：教師出題頁
  - `onReferenceFileChange`：選擇要讓 AI 出題的參考 PDF
  - `generateAIQuestions`：請 AI 依 PDF 產生題目（純生成，不寫 DB），呼叫 `POST .../aiquizzes/generate`
  - `submitAssignment`：發布測驗（把題目寫進 DB），呼叫 `POST .../aiquizzes`
- **`frontend/src/views/course/DiscussionThread.vue`**：見 [discussion.md](discussion.md)；遞迴留言樹元件，本模組直接重用，不重複實作

## 後端程式碼

### Route — `backend/src/routes/AiQuizRoutes.js`（`mergeParams: true`，掛載於 `/api/courses/:courseId/aiquizzes`）

- `POST /generate`（`uploadPdf.single`）
- `POST /`（建立測驗）
- `GET /`（列表）
- `GET /:quizId`（詳情）
- `POST /:quizId/answers`（提交答案）
- `DELETE /:quizId`
- `POST /answers/:answerId/comments`

整支路由檔先經過 `requireCourseMember("courseId")`（`middlewares/courseMember.js`）：只有該課授課老師、修課中的學生/助教（不含已退選）與管理員能進入。各路由再用 `requireRole` 限制身分（見下方 API 表），身分檢查放在 `uploadPdf` 之前，被拒絕的請求不會把檔案寫進磁碟。

### Controller — `backend/src/controllers/AiQuizController.js`

- `generateAIQuestions`：上傳 PDF 讓 AI 出題（純生成，不寫 DB）
- `createQuiz`：發布測驗（把題目寫進 DB）
- `getQuizzes`：取得測驗列表
- `getQuizDetail`：取得測驗詳情（身分取自 `req.user`；測驗不屬於網址上的課程時回 404）

所有方法的帳號、顯示名稱、角色一律取自 `req.user`（名稱由後端查 `students`/`teachers` 表），請求內容裡的 `studentId`、`studentName`、`teacherId`、`userId`、`userName`、`role` 都會被忽略。
- `submitAnswers`：學生提交答案
- `deleteQuiz`：刪除測驗
- `postComment`：在某筆作答下留言

### Service — `backend/src/services/AiQuizService.js`

| 函式 | 做什麼 | 備註 |
| --- | --- | --- |
| `generateQuestionsFromPdf` | 讀 PDF 內容，呼叫 AI 產生題目 | |
| `createQuiz` | 寫入測驗與題目 | |
| `getQuizList` | 查某課程的測驗列表 | |
| `getQuizDetail`（第一次定義） | — | ⚠️ 死碼，被下面第二次定義覆蓋 |
| `submitStudentAnswers` | 寫入學生作答，觸發 AI 即時回饋 | 截止後回 400；已交過回 409（同時送出時由 `StudentAnswers` 唯一鍵擋下） |
| `deleteQuiz` | 刪除測驗 | |
| `getQuizDetail`（第二次定義，實際生效） | 查測驗詳情、題目、作答、留言 | 含留言樹組裝 |
| `buildCommentTree` | 把扁平的留言資料組成巢狀樹狀結構 | |
| `addComment` | 寫入一筆留言 | |

### Model — `backend/src/models/AiQuizModel.js`

| 函式 | 做什麼 | 備註 |
| --- | --- | --- |
| `createQuizWithQuestions` | 寫入 `AIQuizzes` 與 `AIQuestions` | transaction |
| `getQuizzesByCourse` | 查某課程的測驗列表 | |
| `getQuizById` | 查單一測驗（含題目） | |
| `getAllAnswersByQuestion` | 查某題所有學生的作答（同儕作答用） | |
| `saveStudentAnswer` | 寫入學生作答 | `ON DUPLICATE KEY UPDATE` 實際不會觸發，見已知問題 |
| `getStudentAnswersForQuiz` | 查某學生在整份測驗的作答 | |
| `getPeerAnswers` | 查同儕（其他學生）的作答 | |
| `checkStudentSubmission` | 檢查學生是否已作答過 | |
| `deleteQuiz` | 刪除測驗 | |
| `saveComment` | 寫入 `AIQuizComments` | |
| `getCommentsByAnswer` | 查某筆作答底下的留言 | |

## API

| Method | Endpoint | Controller 方法 | 權限 |
| --- | --- | --- | --- |
所有路由都需要是該課成員；下表是額外的身分限制。

| Method | Endpoint | Controller 方法 | 身分 | 備註 |
| --- | --- | --- | --- | --- |
| POST | `/api/courses/:courseId/aiquizzes/generate` | `generateAIQuestions` | teacher、ta | 只收 `.pdf`；`questionCount` 限 1–20；PDF 讀完即刪除 |
| POST | `/api/courses/:courseId/aiquizzes` | `createQuiz` | teacher、ta | body：`title`、`deadline`、`questions`（JSON 字串）、選填 `homework_files` |
| GET | `/api/courses/:courseId/aiquizzes` | `getQuizzes` | 成員 | |
| GET | `/api/courses/:courseId/aiquizzes/:quizId` | `getQuizDetail` | 成員 | 老師/助教拿到 `allAnswers`；學生只拿到自己的作答，答過該題才有 `peerAnswers` |
| POST | `/api/courses/:courseId/aiquizzes/:quizId/answers` | `submitAnswers` | student | body：`answers`（`{ questionId: answerText }`）；截止後回 400，已交過回 409 |
| DELETE | `/api/courses/:courseId/aiquizzes/:quizId` | `deleteQuiz` | teacher、ta | |
| POST | `/api/courses/:courseId/aiquizzes/answers/:answerId/comments` | `postComment` | student、ta、teacher | body：`content`、選填 `parentId`；學生要先回答同一題才能留言 |

## 資料庫

`AIQuizzes`、`AIQuestions`、`StudentAnswers`、`AIQuizComments`，見 [database.md 3.8](../database.md#38-ai-測驗)。`AIQuizzes.courseId` 存 `course_code`、`teacherId`/`StudentAnswers.studentId` 存 `accounts.username`，皆無 DB 層 FK。

## 已知問題（本模組）

| 優先度 | 問題 | 位置 |
| --- | --- | --- |
| Medium | 學生看得到每題的 `discussionPrompt`（老師給 AI 的回饋設定），`getQuizDetail` 沒有依身分過濾欄位 | `AiQuizService.js` |
| Low | 建立/刪除測驗時 `sourceFile` 的實體檔不會被清除 | `AiQuizController.js` |

已修正（2026-11）：路由沒有身分限制、信任前端傳入的身分欄位、沒有檢查測驗屬於哪門課、截止後仍可作答、`getQuizDetail` 重複定義、`uploadPdf` 只看瀏覽器填的 MIME、`StudentAnswers` 缺唯一鍵（同時送出兩次會寫入兩份）。
