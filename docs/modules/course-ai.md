# 模組：課程 AI 助教（Course AI Assistant）

> 所屬文件：[overview.md](../overview.md) ・ [database.md](../database.md) ・ [process-issues.md](../process-issues.md)
> 其他模組：[auth](auth.md) ・ [course](course.md) ・ [announcement](announcement.md) ・ [material](material.md) ・ [discussion](discussion.md) ・ [homework](homework.md) ・ [homework-ai](homework-ai.md) ・ [aiquiz](aiquiz.md) ・ [shared](shared.md)
>
> 核對日期：2026-11-30。作業相關的 AI Prompt 讀寫（`GET/PUT /api/courses/:courseId/ai-prompts`）雖然掛在同一個 `ChatBot.vue` 元件裡，但屬於 [homework-ai](homework-ai.md) 模組，這裡只涵蓋學生聊天、作業提醒、聊天紀錄與課程資料 MCP 整合。

## 這個模組做什麼

學生（含該課助教）跟課程 AI 助教聊天、產生未繳作業提醒、查看聊天紀錄。教師／助教在同一個 UI 元件（`ChatBot.vue`）裡看到的是 Prompt 與資料權限設定表單，不是聊天窗。

AI 助教聊天採用**內嵌式課程資料 MCP（Model Context Protocol）架構**：不再將所有公告、作業與成績一次塞進提示詞，而是由 AI 模型依學生問題自主決定呼叫哪些 MCP 工具按需查詢課程資料，同時沿用教師的「AI 可存取資料」開關控制可註冊的工具範圍。

## 前端程式碼

- **`frontend/src/components/ChatBot.vue`**：**目前只掛載在 `Announcement.vue`**；`savePrompt`/`fetchTeacherPrompt` 屬於 [homework-ai](homework-ai.md)
  - `defineProps`：接收 `courseCode`/`studentCode`/`role`，決定要顯示聊天窗還是教師的 Prompt 設定表單
  - `fetchReminder`：載入未繳作業提醒，呼叫 `POST .../ai-assistant/remind`
  - `fetchChatHistory`：載入過去的聊天紀錄，呼叫 `GET .../ai-assistant/history/:code/:studentCode`
  - `handleSend`：送出一則聊天訊息給 AI 助教，呼叫 `POST .../ai-assistant/ask`

## 後端程式碼

### Route — `backend/src/routes/courseAiRoutes.js`（以 `mergeParams: true` 掛載於 `courseRoutes.js` 的 `/:courseCode`）

- `POST /ai-assistant/ask`（studentSide）
- `POST /ai-assistant/remind`（studentSide）
- `GET /ai-assistant/history/:courseCode/:studentCode`（studentSide）

### Controller — `backend/src/controllers/courseAiController.js`

- `askAi`：驗證使用者本人身分與課程代碼一致性，呼叫 `CourseAiService.askAssistant`，回傳 `{ reply, usedTools }`
- `remindHomework`：產生未繳作業提醒
- `getHistory`：驗證修課成員資格後讀取最新 20 筆聊天紀錄

### Service — `backend/src/services/courseAiService.js`

| 函式 | 做什麼 | 備註 |
| --- | --- | --- |
| `askAssistant` | 驗證修課資格，建立綁定該課程與學生的內嵌 MCP Server，透過 `McpAgentClient` 讓 AI 自主呼叫課程工具回答問題 | 沿用 `course_ai_prompts` 四項權限開關；對話紀錄寫入 `ai_chat_messages` |
| `remindHomework` | 查學生尚未截止且未繳交的個人與小組作業，產生提醒文字 | 使用 `CourseMcpModel.getUpcomingUnsubmittedHomeworks` |

### MCP 層 — `backend/src/mcp/`

| 檔案 | 職責 | 備註 |
| --- | --- | --- |
| `courseDataMcpServer.js` | 以 `@modelcontextprotocol/server`（v2）建立單一請求上下文綁定的只讀課程資料 MCP Server | 課程與學生識別由伺服端閉包綁定，禁止模型傳入跨課程／跨學生參數；學生個資與討論區發言者皆去識別化 |
| `mcpAgentClient.js` | 以 `@modelcontextprotocol/client`（v2）實作共用內嵌式 MCP Client（`InMemoryTransport`）與 OpenAI Tool Calling 多輪呼叫迴圈 | 可供專案內其他 AI 模組復用 |

**MCP 工具清單與權限對應**：

| 工具名稱 | 功能 | 權限開關 |
| --- | --- | --- |
| `get_course_overview` | 課程基本資訊、教師／助教名單、資源數量與目前開放權限 | 一律開放（需為修課成員） |
| `list_course_materials` / `read_course_material` | 教材清單與內容讀取（PDF 分頁擷取、`txt`/`md`/`csv` 純文字） | 一律開放 |
| `list_discussions` / `get_discussion_detail` | 討論主題清單、去識別化留言串與可選 PDF 附件擷取 | 一律開放 |
| `list_quizzes` / `get_quiz_detail` | AI 測驗清單與題目（若開放 `send_student_info` 附帶本人作答狀態；不含評分引導 Prompt） | 一律開放 |
| `list_announcements` / `get_announcement_detail` | 課程公告清單（含已讀狀態）與詳情／PDF 附件擷取 | `send_announcements` |
| `list_homeworks` / `get_homework_detail` | 作業清單、子題說明與 PDF 附件擷取（不含教師評分準則 `ai_prompt`） | `send_assignments` |
| `get_my_homework_status` / `get_my_groups` | 本人個人與小組作業繳交狀態、所屬課程小組 | `send_student_info` |
| `get_my_grades_and_stats` | 本人作業成績、教師評語與全班分數統計 | `send_grades` |

### Model — `backend/src/models/courseAiModel.js`、`backend/src/models/courseMcpModel.js`

| 檔案 / 函式 | 做什麼 | 備註 |
| --- | --- | --- |
| `CourseAiModel.getPromptsByCourseId` | 依 `courses.id` 查該課程的 AI Prompt 與資料存取開關 | 給本模組與 [homework-ai](homework-ai.md) 共用 |
| `CourseAiModel.getPromptsByCourseCode` | 依 `course_code` 查該課程的 AI Prompt 設定 | 給 [homework-ai](homework-ai.md) 的 `getPrompts` 用 |
| `CourseAiModel.upsertPrompts` | 新增或更新該課程的 AI Prompt 設定 | 給 [homework-ai](homework-ai.md) 的 `updatePrompts` 用 |
| `CourseAiModel.saveMessage` | 寫入一則聊天訊息 | |
| `CourseAiModel.getChatHistory` | 查某學生與 AI 助教的最新 N 筆聊天紀錄 | 依 `created_at DESC, id DESC` 取最新 N 筆後轉為遞增順序 |
| `CourseMcpModel.*` | 課程資料 MCP 與修課驗證的參數化 SQL 查詢層 | 涵蓋課程總覽、公告、教材、作業、繳交狀態、成績統計、小組、討論區、測驗 |

## API

| Method | Endpoint | Controller 方法 | 權限 |
| --- | --- | --- | --- |
| POST | `/api/courses/:courseCode/ai-assistant/ask` | `askAi` | JWT + (student, ta) + 修課成員 |
| POST | `/api/courses/:courseCode/ai-assistant/remind` | `remindHomework` | JWT + (student, ta) + 修課成員 |
| GET | `/api/courses/:courseCode/ai-assistant/history/:courseCode/:studentCode` | `getHistory` | JWT + (student, ta) + 修課成員 |

## 資料庫

`ai_chat_messages`、`course_ai_prompts`（以及 MCP 只讀存取之課程相關表：`courses`、`enrollments`、`announcements`、`course_materials`、`homeworks`、`homework_questions`、`homework_submissions`、`course_groups`、`course_group_memberships`、`discussion_rooms`、`threads`、`AIQuizzes`、`AIQuestions`、`StudentAnswers`），見 [database.md](../database.md)。

## 已知問題（本模組）

| 優先度 | 問題 | 位置 |
| --- | --- | --- |
| Medium | `remindHomework` 對教師角色也會被 `ChatBot.vue` 呼叫（無角色檢查即觸發），後端回 403 被前端 catch 吞掉，只是多打一次無效 API | `ChatBot.vue` |
| Medium | `ChatBot.vue` 用 `v-html="renderMarkdown(...)"` 渲染 AI 回覆與提醒，只經過 `marked`，沒有 sanitize，有 XSS 風險 | `components/ChatBot.vue` |
