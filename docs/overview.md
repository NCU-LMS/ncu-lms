# 系統文件(總覽)

> 給加入本專案的同伴們閱讀，用來快速理解系統現況，並作為開發時的共同規格。
>
> 核對日期：**2026-10-13**。無法從程式碼確認的地方會標示 **TODO / 待確認**。

| 文件 | 內容 |
| --- | --- |
| **overview.md**（本文件） | 系統概述、架構、跨層資料流程、部署、環境變數、開發流程、問題總表 |
| [modules/](modules/README.md) | **依模組拆分**的頁面/API/資料表對照，每個模組一個檔案，附前後端程式碼的檔案＋函式名稱（見下方模組索引） |
| [database.md](database.md) | MySQL：資料表、鍵值慣例、ER 圖、建表方式、DB 已知問題 |
| [process-issues.md](process-issues.md) | 依 git 歷史稽核出的流程現況問題（版控協作、測試、CI、Schema 管理、機密、文件、部署） |
| [workflow.md](workflow.md) | 團隊**正式採用、必須遵守**的開發流程規則（Jira/Discord/GitHub 工作流程、程式規範、PR/Review/部署） |


### 模組索引

**帳號與課程基礎**

| 模組 | 涵蓋範圍 |
| --- | --- |
| [auth](modules/auth.md) | 管理員建帳號（單筆/Excel 批次）、登入、忘記密碼、改密碼、頭貼、email、課程層級助教判斷 |
| [course](modules/course.md) | 課程搜尋、加選課、建立課程、管理員所有課程總覽、教師/助教聯絡資訊 |
| [student-list](modules/student-list.md) | 管理員/教師/助教管理課程學生名冊：手動加選/改身分、指定課程助教、Excel 整批同步 |
| [group](modules/group.md) | 課程小組：建立/加入/退出、招募與加入申請、組長轉移、小組作業彙整 |

**課程內容**

| 模組 | 涵蓋範圍 |
| --- | --- |
| [announcement](modules/announcement.md) | 課程公告、已讀狀態、編輯/刪除 |
| [material](modules/material.md) | 課程教材上傳/置換/下載/刪除 |
| [discussion](modules/discussion.md) | 討論區主題、巢狀留言、編輯/刪除、AI 自動回覆 |

**作業**

| 模組 | 涵蓋範圍 |
| --- | --- |
| [homework](modules/homework.md) | 作業 CRUD、繳交（多檔）、收回、批改、歷程、匯出 |
| [homework-ai](modules/homework-ai.md) | 作業 AI 預評分、AI 解惑聊天、課程 Prompt 設定 |

**AI 助教與測驗**

| 模組 | 涵蓋範圍 |
| --- | --- |
| [course-ai](modules/course-ai.md) | 課程 AI 助教聊天、作業提醒、聊天紀錄 |
| [aiquiz](modules/aiquiz.md) | AI 出題、學生作答、AI 即時回饋、留言 |

**系統基礎設施**

| 模組 | 涵蓋範圍 |
| --- | --- |
| [notification](modules/notification.md) | 站內通知（鈴鐺）與 email 通知信、作業截止批改提醒排程 |
| [shared](modules/shared.md) | 不屬於單一模組的共用基礎設施 |

---

## 1. 系統概述

此系統是中央大學 LMS 開發小組開發的課程管理系統（LMS），目標是**取代校內現行的 eeclass 系統**，而非獨立的示範／學習用專案。這代表：

- 最終使用者是全校實際修課的師生，資料（成績、作業、討論內容）是真實且需要長期保存的，不是測試資料。
- 安全性與資料正確性相關的問題（見第 9 章、各分冊「已知問題」）在正式上線前都需要被視為必須處理的項目，而非「demo 可接受」的技術債。
- 正式對外名稱待定。

### 1.1 使用者角色

帳號角色存於 `accounts.role`，共三種。**系統不開放自行註冊，所有帳號由管理員建立**（第一個管理員用 `backend/scripts/seedAdmin.js` 建立，見 README）；**助教不是帳號角色，是課程層級身分**。

| 角色 | 說明 | 資料表 |
| --- | --- | --- |
| `student` | 選課、繳交作業、參與討論、AI 測驗、AI 助教 | `students` |
| `teacher` | 建立課程、發布公告 / 作業 / 測驗、批改、設定 AI Prompt | `teachers` |
| `admin` | 系統管理員：建立帳號（單筆或 Excel 批次）、建立課程、檢視所有課程、管理任何課程的學生名冊（含指定助教）。**不參與課程內容**，進課程頁只看得到學生名冊 | `admins` |

**助教（`ta`）**：帳號本身是 `student`，授課教師或管理員在某門課的[學生名冊](modules/student-list.md)勾選後，該生的 `enrollments.role` 在這門課變成 `ta`。同一帳號可以在 A 課是助教、B 課是一般學生。後端由 `middlewares/courseRole.js` 依請求所屬課程把 `req.user.role` 換成 `ta`，前端 `getRoleFromToken()` 同樣課程感知（見 [auth 模組](modules/auth.md#課程層級助教--backendsrcmiddlewarescourserolejs)）。助教在自己帶的課具備教師端權限（發公告、建討論、發作業、批改、設 AI Prompt、傳教材、管理名冊但不能指派助教），**不能繳交該課作業**，也不能建立課程（只有 admin、teacher 能建課）；前端 ChatBot 對助教只顯示 Prompt 設定，不顯示聊天。

角色權限細節見 [第 11.3 節](#113-驗證與授權)。

---

## 2. 系統架構

- **Frontend**：Vue 3 SPA（Vite），透過 axios 呼叫 REST API，JWT 存於 localStorage。
- **Backend**：Node.js + Express 5，分層為 Route → Controller → Service → Model。
- **Database**：MySQL（`mysql2/promise` 連線池）。
- **AI**：OpenAI Chat Completions API（預設 `gpt-4o-mini`），後端以原生 `fetch` 呼叫。
- **檔案**：存在後端本機 `backend/uploads/`，multer 處理上傳，`express.static` 對外提供。

```mermaid
flowchart TB
    subgraph Browser["瀏覽器"]
        FE["Vue 3 SPA<br/>frontend/"]
    end

    subgraph Server["Node.js（單一 Express App）"]
        API["Express REST API<br/>backend/server.js"]
        MW["Middlewares<br/>authMiddleware / requireRole / upload(multer)"]
        STATIC["express.static('/uploads')<br/>⚠️ 未驗證"]
    end

    DB[("MySQL<br/>classroom_data")]
    FILES[["本機檔案系統<br/>backend/uploads/"]]
    OPENAI["OpenAI Chat Completions API"]

    FE -- "JSON + Bearer JWT (axios)" --> API
    API --> MW
    API -- "SQL (連線池)" --> DB
    API -- "寫入上傳檔 (multer)" --> FILES
    API -- "讀取 PDF 文字 (pdfjs-dist)" --> FILES
    API -- "Prompt" --> OPENAI
    OPENAI -- "JSON / 文字" --> API
    FE -- "下載 / 預覽檔案" --> STATIC
    STATIC --> FILES
```

### 2.1 技術總覽

| 層級 | 技術 |
| --- | --- |
| Frontend | Vue 3、Vite 7、vue-router 5、axios、Tailwind CSS 3、marked；無狀態管理套件 |
| Backend | Node.js（ESM）、Express 5、mysql2、jsonwebtoken、bcryptjs、multer、pdfjs-dist + canvas、nodemailer、uuid |
| Database | MySQL |
| AI | OpenAI Chat Completions REST API |
| 測試 | **無** |
| CI/CD | **無**（沒有 `.github/workflows`） |

---

## 3. 專案結構

```text
eeclass/
├── frontend/            # Vue 3 前端（獨立子專案）→ 目錄細節見第 11.5 節
├── backend/             # Express 後端（獨立子專案）→ 目錄細節見第 11.1 節
│   ├── scripts/initDB.js  # 建表腳本 → 見 database.md
│   ├── scripts/seedAdmin.js # 建立第一個管理員（見 README）
│   └── uploads/           # 上傳檔案（執行時自動建立）
├── db/                  # ⚠️ 舊版 Python 建表 / 種子腳本與舊 ER 圖，不要使用
├── docs/                # 本文件
├── package.json         # 只提供 frontend:* / backend:* 捷徑指令
├── README.md            # 專案啟動說明
└── index.html, vite.config.js, tailwind.config.js, postcss.config.js,
    jsconfig.json, eslint.config.js, public/ ...   # ⚠️ 拆成前後端前的殘留檔，未使用
```

根目錄的 Vite / Tailwind 等設定是專案拆分為 `frontend/` + `backend/` 之前留下的，目前不參與任何啟動流程；實際生效的是 `frontend/` 內的設定。根目錄 `package.json` 只有捷徑指令有作用（另有一個沒用到的 `axios` 相依）。

---

## 4. 跨層資料流程

### 4.1 登入

```mermaid
sequenceDiagram
    actor User as 使用者
    participant FE as Frontend (Login.vue)
    participant API as Backend
    participant DB as MySQL

    User->>FE: 輸入帳號密碼
    FE->>API: POST /api/auth/login {username, password}
    API->>DB: SELECT * FROM accounts WHERE username=? OR email=?
    DB-->>API: account
    API->>API: bcrypt.compare → 簽發 JWT {sub: username, role}
    API-->>FE: { message, username, role, token, mustChangePassword }
    FE->>FE: localStorage 存 accessToken / user / mustChangePassword
    FE-->>User: 導向 /change-password、/dashboard（管理員為 /admin/accounts）
    Note over FE: 之後每個請求由 axios 攔截器帶上 Authorization: Bearer <token>
```

### 4.2 作業繳交 → 學生 AI 自評 → 教師批改

```mermaid
sequenceDiagram
    actor Student as 學生
    actor Teacher as 教師
    participant FE_S as HomeworkStudent.vue
    participant API as Backend
    participant DB as MySQL
    participant AI as OpenAI
    participant FE_T as HomeworkGrade.vue

    Student->>FE_S: 作答 / 上傳檔案，送出
    FE_S->>API: POST /api/homeworks/:hwId/submissions (multipart)
    API->>DB: upsert homework_submissions (is_submitted=1)
    API->>DB: INSERT homework_submission_histories (submit)
    API-->>FE_S: { message }

    Student->>FE_S: 產生 AI 預估評分
    FE_S->>API: POST /api/homeworks/:hwId/self-estimate
    loop 每個子題
        API->>DB: 讀題目 / 繳交內容
        API->>API: 擷取附件與學生 PDF 文字
        API->>AI: Chat Completions (jsonMode)
        AI-->>API: { suggested_score, reason }
    end
    API->>DB: UPDATE homework_submissions SET ai_estimated_* (⚠️ 欄位未建表)
    API->>DB: INSERT histories (student_self_estimate)
    API-->>FE_S: { suggested_score, reason, perQuestion }

    Teacher->>FE_T: 開啟批改頁
    FE_T->>API: GET /api/submissions/:id、GET /api/homeworks/:hwId
    API-->>FE_T: 繳交內容 + 題目
    Teacher->>FE_T: 逐題給分 / 評語，送出
    FE_T->>API: POST /api/submissions/:id/grade
    API->>DB: UPDATE score / feedback / graded_details / graded_at
    API->>DB: INSERT histories (teacher_grade)
    API-->>FE_T: { message }
```

### 4.3 討論區留言 → AI 自動回覆

```mermaid
sequenceDiagram
    actor User as 學生 / 助教 / 教師
    participant FE as DiscussionDetail.vue
    participant API as Backend (DiscussionService)
    participant DB as MySQL
    participant AI as OpenAI

    User->>FE: 輸入留言
    FE->>API: POST /api/discussions/:roomId/threads {content, parent_thread_id?}
    API->>DB: INSERT threads（student_id = accounts.id）
    API->>DB: SELECT discussion_rooms（ai_prompt, file_path）
    alt 沒有 ai_prompt
        API-->>FE: { message }
    else 有 ai_prompt
        API->>API: 擷取附件 PDF 文字
        API->>DB: 沿 parent_thread_id 往上追溯對話
        API->>AI: system = ai_prompt，user = 主題 + PDF + 對話
        AI-->>API: 回覆文字
        API->>DB: INSERT threads（student_id = 'AI'，回覆使用者留言）
        API-->>FE: { message }
    end
    FE->>API: GET /api/discussions/:roomId/threads
    API-->>FE: { room, threads }
    FE-->>User: 以 DiscussionThread.vue 組成樹狀顯示
```

### 4.4 AI 測驗：PDF 出題 → 作答 → AI 回饋

```mermaid
sequenceDiagram
    actor Teacher as 教師
    actor Student as 學生
    participant FE_T as AIQuizCreate.vue
    participant FE_S as AIQuizDetail.vue
    participant API as Backend
    participant AI as OpenAI
    participant DB as MySQL

    Teacher->>FE_T: 上傳 PDF、設定題數
    FE_T->>API: POST .../aiquizzes/generate (multipart)
    API->>API: 擷取 PDF 前 20 頁
    API->>AI: 出題 (jsonMode)
    AI-->>API: { questions }
    API-->>FE_T: { questions }（不寫 DB）
    Teacher->>FE_T: 編輯題目 / 回饋 Prompt，發布
    FE_T->>API: POST .../aiquizzes (multipart)
    API->>DB: INSERT AIQuizzes + AIQuestions（transaction）

    Student->>FE_S: 作答，送出
    FE_S->>API: POST .../aiquizzes/:quizId/answers
    loop 每題
        API->>AI: 依該題 discussionPrompt 產生回饋
        AI-->>API: 回饋文字
        API->>DB: INSERT StudentAnswers（含 aiFeedback）
    end
    FE_S->>API: GET .../aiquizzes/:quizId?role=&studentId=
    API-->>FE_S: 我的作答 + 同儕作答 + AI 回饋 + 留言樹
```

---

## 5. 各層責任(現況)

| 層 | 負責 | 現況落差 |
| --- | --- | --- |
| Frontend | UI、表單、檔案選取 / 下載、Markdown 渲染、依 JWT 角色切換畫面 | AI 測驗頁把 `role` / `studentId` 傳給後端當身分依據，這本應由後端判斷 |
| Backend | JWT 簽發驗證、角色授權、商業邏輯與 transaction、組 Prompt 呼叫 AI、上傳限制 | 資源歸屬檢查普遍缺少；輸入驗證只有 Auth 較完整；`/uploads` 無保護 |
| Database | 資料持久化 | 多數關聯沒有 FK，完整性靠程式維護；沒有正式 migration |

---

## 6. 部署與環境

### 6.1 執行方式

| 項目 | 指令 | 說明 |
| --- | --- | --- |
| 前端開發 | `cd frontend && npm install && npm run dev` | Vite dev server，預設 `http://localhost:5173` |
| 前端建置 | `npm run build`、`npm run preview` | |
| 後端開發 | `cd backend && npm install && npm run dev` | `node --watch server.js`，預設 `http://127.0.0.1:5000` |
| 後端正式 | `npm run start` | `node server.js`；沒有 PM2 / systemd 設定 |
| 根目錄捷徑 | `npm run frontend:dev`、`frontend:build`、`frontend:lint`、`backend:dev`、`backend:start` | |
| 建表 | `cd backend && node scripts/initDB.js` | 需先手動 `CREATE DATABASE`，見 [database.md](database.md#11-建表方式) |

後端啟動時會先執行 `ensureSchema()` 補欄位，再開始監聽；不會建立資料庫本身。

### 6.2 環境變數

**Backend**（`backend/.env`，樣板為 `backend/.env.example`）

| 變數 | 用途 | 預設值 | 在 .env.example |
| --- | --- | --- | --- |
| `PORT` | API 埠號 | `5000` | ✅ |
| `DB_HOST` | MySQL host | `localhost` | ✅ |
| `DB_USER` | MySQL 帳號 | `root` | ✅ |
| `DB_PASSWORD` | MySQL 密碼 | （空） | ✅ |
| `DB_NAME` | 資料庫名稱 | `classroom_data` | ✅ |
| `OPENAI_API_KEY` | OpenAI Key，未設定時所有 AI 功能失敗 | — | ✅ |
| `OPENAI_MODEL` | 模型 | `gpt-4o-mini` | 有 |
| `AI_DEPLOYMENT_MODE` | AI 部署模式：`cloud`（雲端，送出前執行去識別化）或 `local`（地端，略過去識別化） | `cloud` | 有 |
| `OPENAI_API_URL` | OpenAI 相容 API 端點（可選，用於切換地端推論服務） | `https://api.openai.com/v1/chat/completions` | 有（註解） |
| `PASSWORD_RECOVERY_CODE` | 忘記密碼共用代碼 | `20260519` | ✅ |
| `JWT_SECRET` | JWT 密鑰。⚠️ 未設定時使用寫死字串 | `eeclass-dev-secret-change-in-production` | ❌ |
| `JWT_EXPIRES_IN` | JWT 效期 | `7d` | ❌ |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | 重設密碼信（目前沒有觸發流程） | 未設定 `SMTP_HOST` 時不寄信 | ❌ |

**Frontend**（`frontend/.env`，樣板為 `frontend/.env.example`）

| 變數 | 用途 | 預設值 |
| --- | --- | --- |
| `VITE_API_BASE_URL` | 後端 base URL；空字串時走 Vite proxy | `http://127.0.0.1:5000` |

### 6.3 正式環境

**TODO**：目前沒有任何正式環境設定（沒有 Dockerfile、docker-compose、Nginx、HTTPS、CI/CD、process manager）。上線前至少需要：反向代理 + HTTPS、process manager 或容器化、設定 `JWT_SECRET`、CORS 白名單、`/uploads` 存取控制、資料庫備份策略。

---

## 7. Quick Start

```sh
# 1. 準備資料庫：安裝並啟動 MySQL，建立空的 schema
#    CREATE DATABASE classroom_data;

# 2. 後端
cd backend
npm install
cp .env.example .env        # 填入 DB 連線、OPENAI_API_KEY，並自行加上 JWT_SECRET
node scripts/initDB.js      # 建立 / 補齊資料表
npm run dev                 # http://127.0.0.1:5000

# 3. 前端（另開終端機）
cd frontend
npm install
cp .env.example .env
npm run dev                 # http://localhost:5173
```

> `cp` 在 macOS、Linux、Git Bash、PowerShell 都能用。只有 Windows 的命令提示字元（cmd）要改成 `copy .env.example .env`。

系統沒有自行註冊功能。新資料庫先建立第一個管理員：`cd backend && node scripts/seedAdmin.js <帳號> <姓名> <密碼>`，登入後在「帳號管理」建立教師／學生帳號（或上傳名單 Excel 批次建立），再到「所有課程」建課、在課程的「學生名冊」上傳名單。`db/seed_data.py` 產生的帳號因雜湊演算法不相容而無法登入。要測試教師 / 學生 / 助教不同視角，請分別登入不同帳號（助教要由教師在名冊勾選）。

### 程式碼位置速查

| 我想找… | 位置 |
| --- | --- |
| 前端頁面 / 路由 | `frontend/src/views/`、`frontend/src/router/index.js` |
| 前端 API client | `frontend/src/api/client.js` |
| 後端 API 路徑 | `backend/src/routes/*.js` |
| 後端商業邏輯 | `backend/src/services/*.js` |
| 後端 SQL | `backend/src/models/*.js` |
| 資料表定義 | `backend/scripts/initDB.js`、`backend/src/utils/ensureSchema.js` |
| AI 邏輯 | `backend/src/services/*Ai*.js`、`discussionService.js`、`utils/openaiHelper.js` |

---

## 8. 開發流程

團隊**正式採用、必須遵守**的開發流程（Jira/Discord/GitHub 工作流程、Ticket 規範、commit/PR 格式、Code Review、部署）已整理在 [workflow.md](workflow.md)

整體流程一張圖：

```mermaid
flowchart LR
    A["Jira 領取任務<br/>Assignee 設成自己<br/>To Do → In Progress"] --> B["從 main 開分支<br/>feature/NL-123-xxx"]
    B --> C["開發 + 本機測試<br/>小步 commit"]
    C --> D["push + 開 Pull Request<br/>Jira → Code Review"]
    D --> CI{"🟡 CI 自動測試 + Lint<br/>(尚未實作)"}
    CI -- 失敗 --> C
    CI -- 通過 --> E{"Code Review<br/>專案負責人 + 另 1 人同意"}
    E -- 要修改 --> C
    E -- 通過 --> F["Squash merge 進 main<br/>刪除分支"]
    F --> G["Jira → Done"]
```

依 git 歷史稽核出的現況證據（分支狀態、commit 品質等）見 [process-issues.md](process-issues.md)；新增/修改資料表的具體規範見 [database.md 第 6 節](database.md#6-修改資料庫時的規範)（`workflow.md` 第 3.5 節也有對應規則，兩邊內容一致）。

---

## 9. 問題總表

只列問題與建議，未修改任何程式碼。詳細說明見各分冊。

### High

1. `/uploads` 完全公開，不需登入即可下載所有上傳檔。→ [shared 模組](modules/shared.md)
2. `JWT_SECRET` 有寫死的 fallback，且未列在 `.env.example`。→ [auth 模組](modules/auth.md)
3. `homework_submissions.ai_estimated_*` 欄位未建立，AI 評分 API 在新環境會失敗。→ [database](database.md#34-作業)
4. `db/*.py` 內含明文 MySQL 密碼，且已在 git 歷史中。→ [database](database.md#5-舊版腳本)
5. 沒有資源歸屬檢查；AI 測驗管理 API 沒有角色限制，且信任前端傳入的身分。→ [homework 模組](modules/homework.md)、[aiquiz 模組](modules/aiquiz.md)
6. 課程 / 使用者鍵值混用導致 AI 功能查錯資料：作業 AI 讀不到課程 Prompt、AI 助教讀不到作業與學生資訊。→ [database](database.md#7-已知問題)

### Medium
1. Email 忘記密碼流程未完成。→ [auth 模組](modules/auth.md)
2. 多數關聯沒有 FK；自然鍵 / 代理鍵混用。→ [database](database.md#2-鍵值慣例最容易踩雷的地方)
3. `StudentAnswers` 缺 UNIQUE，重新作答會新增資料。→ [database](database.md#38-ai-測驗)
4. AI 助教聊天紀錄取到的是最早而非最近的訊息。→ [course-ai 模組](modules/course-ai.md)
5. ChatBot 以 `v-html` 渲染 AI 內容未 sanitize。→ [course-ai 模組](modules/course-ai.md)
6. 教師 AI 預評分沒有前端入口；學生重新整理後看不到 AI 預估分數。→ [homework-ai 模組](modules/homework-ai.md)
7. AI 解惑的對話由前端提供，可被注入 system 訊息。→ [homework-ai 模組](modules/homework-ai.md)
8. API 回應格式不一致。→ [process-issues.md](process-issues.md)
9. CORS 全開、沒有 rate limit / 安全標頭。→ [shared 模組](modules/shared.md)

### Low

1. 根目錄殘留的舊前端設定檔、前端鷹架元件、`homeworkAiModel.js`、`pdf-parser` 相依。
2. `AiQuizService.getQuizDetail` 重複定義。
3. 命名與語意不符（`homework_questions.ai_prompt`、`threads.student_id`）。
4. 刪除作業 / 討論 / 測驗不會刪除實體檔。
5. 根目錄 README 的 `localStorage.userRole` 測試方法已失效。
6. 沒有自動化測試與 CI。
7. `db/__pycache__/*.pyc` 被誤提交進版本控制；`backend/.env.example` 的 SMTP 設定區塊重複出現兩次；`db/seed_data.py` 仍寫入 `ta` 角色帳號（該角色已不存在）。

---

### 9.1 問題複查（2026-10-17）

對照 `main` 合併 PR #4 之後的程式碼逐項複查，結果如下：

**已解決（已從各分冊與上方總表移除）**

| 問題 | 解決方式 |
| --- | --- |
| `pdfHelper` catch 變數寫成 `error`、實際是 `err` | `utils/pdfHelper.js` 現在 log 的是 `err`，PDF 解析失敗回傳空字串 |
| `upsertPrompts` 呼叫作用域外的 `res` | 改成 `throw new Error("找不到課程")`，INSERT 分支參數數量也已對齊 |
| 助教在 DB 層被視為學生、權限在不同功能間不一致 | 助教改為課程層級身分（`enrollments.role = 'ta'`），權限只在自己帶的課有效，見 [auth 模組](modules/auth.md#課程層級助教--backendsrcmiddlewarescourserolejs) |
| 助教可建立課程的權限／行為不一致 | 路由改為只有 admin、teacher 能建課 |
| 批次匯入 API 是 Public，只靠選填的匯入驗證碼 | 公開的 `/api/auth/bulk-register*` 與 `modules/bulk-account-import/` 整個移除，改為 admin 才能呼叫的 `/api/auth/accounts/import` |
| 全專案不開放註冊的資安疑慮（任何人可自行註冊成教師） | 移除 `/api/auth/register`，只有管理員能建帳號 |
| 討論區在 MySQL 8 預設定序下查詢失敗 | `discussionModel` 的 JOIN 兩邊都 CAST，已修正 |
| `db/create_db.py` 寫死明文 MySQL 密碼 | 目前檔案改讀 `backend/.env`（⚠️ 但**舊密碼仍在 git 歷史中**，密碼需要更換，所以上方 High #4 仍保留） |

**仍然存在（逐項重新核對過）**：`/uploads` 公開、`JWT_SECRET` fallback 且未列入 `.env.example`、`ai_estimated_*` 欄位仍沒有任何建表/補欄位腳本、資源歸屬檢查缺失、AI 測驗 API 無角色限制且信任前端傳入的 `studentId`、課程/使用者鍵值混用、Email 忘記密碼流程沒有呼叫端、多數關聯無 FK、`StudentAnswers` 無 UNIQUE、AI 助教聊天紀錄取最早 n 筆（`ORDER BY created_at ASC`）、ChatBot 的 `v-html`、CORS 全開且沒有 rate limit、`getQuizDetail` 重複定義、根目錄殘留舊前端設定與鷹架元件、README 的 `userRole` 測試方法、刪除資料不清實體檔、沒有自動化測試與 CI、新增的表/欄位只寫進 `ensureSchema.js`（沒進 `initDB.js`）。

**這次新增的問題**

| 優先度 | 問題 | 位置 |
| --- | --- | --- |
| Medium | 管理員沒有停用/刪除帳號、重設他人密碼的功能 | [auth 模組](modules/auth.md) |
| Medium | 名冊同步「名單沒有的人一律退選」，沒有預覽或二次確認 | [student-list 模組](modules/student-list.md) |
| Low | `courseRole` 對每個帶課程參數的學生請求多打 1～2 次 DB 查詢，沒有快取 | [auth 模組](modules/auth.md) |
| Low | 舊 token 的 `role: "ta"` 靠後端相容處理，要等過期才乾淨 | [auth 模組](modules/auth.md) |
| Low | `db/__pycache__/*.pyc`、重複的 `.env.example` SMTP 區塊、`seed_data.py` 的 `ta` 帳號 | 見上方 Low #7 |

---

## 10. 文件核對紀錄(2026-09-27)

本次整理時，將舊版文件內容逐項與程式碼比對，修正了下列**與程式碼不符**的描述：

| 舊文件描述 | 程式碼實際行為 |
| --- | --- |
| 用重設代碼重設密碼後會標記 `must_change_password = 1` | 設為 **0**；只有「建立帳號」會設為 1 |
| 助教可建立課程（`requireRole('teacher','ta')`） | 路由放行，但 Service 找不到教師資料而失敗 |
| `DiscussionThread.vue` 位於 `components/` | 位於 `views/course/` |
| `AIQuizDetail.vue` 以 `v-html` 渲染 AI 回覆 | 使用 `{{ }}` 文字插值，沒有 XSS 問題；只有 `ChatBot.vue` 用 `v-html` |
| ChatBot：「學生 / 助教看到聊天視窗」 | 助教看到的是 Prompt 設定表單，只有學生看到聊天 |
| AI 助教歷史 API 取「近 20 筆」 | `ORDER BY created_at ASC LIMIT 20`，取到的是**最早** 20 筆 |
| AI 解惑「前端只送近 16 則」 | 前端送全部，**後端**取最後 16 則 |
| 系統已實作「教師單題 / 整份 / 批次 AI 預評分」 | 只有後端 API，前端沒有任何呼叫 |
| `homework_questions.discussion_prompt` 以 ALTER 加入 | `CREATE TABLE` 已包含（另有一段重複的 ALTER） |
| `homework_submissions.graded_details` 為 JSON 型別 | `TEXT`，內容是 JSON 字串 |
| 開發流程提到 `docs/system-architecture.md` | 該檔不存在，已改為本系列文件 |
| README 的 `localStorage.userRole` 切換方法（標為待確認） | 已確認無效，角色只從 JWT 讀取 |

新發現、舊文件未記載的問題：作業 AI 與 AI 助教因鍵值錯誤查不到資料、`upsertPrompts` INSERT 分支錯誤、單題評分 `question_order` 恆為 undefined、AI 測驗提交 / 留言信任 body 身分、AI 測驗無截止時間檢查、AI 解惑可被注入 system 訊息、學生重新整理後看不到 AI 預估分數、`seed_data.py` 雜湊不相容、`discussion_rooms.room_name` 未使用、刪除資料不清實體檔、`pdf-parser` 與 `homeworkAiModel.js` 未使用。

舊文件中其他描述（API 路徑與權限、資料表與 FK、`/uploads` 公開、JWT fallback、`ai_estimated_*` 缺欄位、`pdfHelper` 與 `upsertPrompts` 的錯誤、`getQuizDetail` 重複定義等）經核對與程式碼相符，已保留。

**2026-10-06 更新**：`frontend.md`、`backend.md` 兩份文件已刪除。裡面「跨模組、不屬於單一模組」的內容（技術細節、分層、AI 實作總覽、驗證授權、安全機制、前端登入狀態處理、前端 API 呼叫慣例）搬進本文件第 11 章；原本就已經搬到 [modules/](modules/README.md) 的各頁面/API/已知問題細節沒有變動。

---

## 11. 前後端技術細節補充

> 這裡收錄原本 `frontend.md`／`backend.md` 裡「跨模組、不屬於單一模組」的內容。各模組各自的頁面/API/已知問題請見 [modules/](modules/README.md)；目前的問題/待辦事項見第 9 章與 [process-issues.md](process-issues.md)。

### 11.1 後端分層與目錄

後端一律遵守分層，每一層只做自己的事：

| 層 | 放什麼 | 不能放什麼 |
| --- | --- | --- |
| Route | 路徑、`authMiddleware`、`requireRole` | 商業邏輯 |
| Controller | 讀 `req`、決定 HTTP 狀態碼、回傳 `res` | SQL |
| Service | 商業邏輯、transaction、組 AI 提示詞 | `req` / `res` |
| Model | SQL | 商業邏輯 |

例外（Controller / Service 直接 `import { pool }` 寫 SQL，略過 Model）：`controllers/homeworkAiController.js`、`controllers/courseAiController.js`、`services/courseAiService.js`。另外 `services/discussionService.js` 直接用 `fetch` 呼叫 OpenAI，沒有經過 `utils/openaiHelper.js`。

```text
backend/
├── server.js              # 進入點：cors、json、/uploads 靜態檔、掛載 routes、errorHandler、ensureSchema 後 listen
├── scripts/initDB.js      # 建表 / 補欄位（可重複執行）
└── src/
    ├── config/db.js       # MySQL 連線池
    ├── middlewares/
    │   ├── authMiddleware.js   # 驗證 Bearer JWT → req.user = { username, role }
    │   ├── requireRole.js      # 角色白名單，否則 403
    │   ├── courseRole.js       # 依請求所屬課程，把該課助教的 req.user.role 換成 ta
    │   ├── upload.js           # multer：upload / uploadAvatar / uploadPdf / uploadSpreadsheet
    │   └── errorHandler.js     # 統一錯誤回應，不外洩內部訊息
    ├── routes/ / controllers/ / services/
    ├── models/            # 唯一可以直接寫 SQL 的地方；homeworkAiModel.js 未被任何檔案引用（死碼）
    └── utils/
        ├── openaiHelper.js     # 呼叫 OpenAI（支援 jsonMode）
        ├── pdfHelper.js        # 擷取 PDF 文字（預設前 20 頁、最多 50,000 字）
        ├── deidentify.js       # 送往外部 AI 前將帳號／組員／同學個資與可選敏感正則資料匿名化
        ├── jwt.js / mailer.js / aiJsonParse.js / dbHistoryLogger.js / ensureSchema.js
```

路由掛載順序（`server.js`）：

```js
app.use("/uploads", express.static(uploadsRoot));          // ⚠️ 無驗證
app.use("/api/auth", authRoutes);
app.use("/api/courses", authMiddleware, courseRoutes);     // 內含 courseAiRoutes、AiQuizRoutes
app.use("/api/announcements", authMiddleware, announcementRoutes);
app.use("/api/discussions", authMiddleware, discussionRoutes);
app.use("/api", authMiddleware, homeworkRoutes);           // homeworkRoutes 內又 router.use(authMiddleware) 一次（多餘）
app.use("/api", authMiddleware, homeworkAiRoutes);
app.use(errorHandler);
```

檔案上傳限制（`middlewares/upload.js`）：

| Middleware | 用途 | 限制 | 儲存位置 / 檔名 |
| --- | --- | --- | --- |
| `upload` | 作業、繳交、教材 | ≤ 50MB；副檔名白名單：pdf、doc(x)、ppt(x)、xls(x)、csv、txt、md、png、jpg、jpeg、gif、webp、zip | `uploads/<timestamp>-<random><ext>` |
| `uploadAvatar` | 頭貼 | ≤ 2MB；png、jpg、jpeg、gif、webp | `uploads/avatars/...` |
| `uploadPdf` | 討論區附件、AI 測驗 | ≤ 10MB；mimetype 必須是 `application/pdf` | `uploads/...` |
| `uploadSpreadsheet` | 帳號批次匯入、學生名冊同步 | ≤ 5MB；僅 `.xlsx` | 只放記憶體，不寫入磁碟 |

資料庫中的路徑格式不一致：作業 / 教材 / AI 測驗 / 頭貼存 `/uploads/xxx`，討論區存 `uploads/xxx`（無開頭斜線）。前端 `utils/files.js` 會自動補斜線。

### 11.2 AI 功能實作總覽

所有 AI 呼叫都走 OpenAI Chat Completions（`OPENAI_MODEL`，預設 `gpt-4o-mini`）。未設定 `OPENAI_API_KEY` 時 `openaiHelper` 會丟出「OPENAI_API_KEY 未設定」。

| 功能 | 位置 | System prompt 來源 | 附加資料 | 輸出 |
| --- | --- | --- | --- | --- |
| 作業 AI 預評分 | `homeworkAiService.runAiGradeQuestion` | 固定說明 + 課程 `grading_prompt`（⚠️ 實際讀不到，見 [homework-ai 已知問題](modules/homework-ai.md)） | 題目、子題 `ai_prompt`（評分準則）、老師附件 PDF（最多 5 個、各前 10 頁）、學生作答（檔案題若為 PDF 會擷取內容） | JSON `{ suggested_score, reason }`，JSON 解析失敗最多重試 3 次 |
| 作業 AI 解惑 | `homeworkAiService.chatWithTutor` | 「禁止透露評分標準、蘇格拉底式提問」+ 題目說明 + 子題 `discussion_prompt` + 課程 `discussion_prompt` + 附件 PDF | 前端送來的對話（取最後 16 則） | 純文字 |
| 課程 AI 助教 | `courseAiService.askAssistant` | 課程 `chat_prompt` | 依開關附加：近 5 筆公告、近 5 份作業與子題、學生已交/未交作業、個人成績與全班統計；加上最早 10 筆聊天紀錄 | 純文字，寫入 `ai_chat_messages` |
| 未繳作業提醒 | `courseAiService.remindHomework` | 固定「親切助教」提示 | 未過期且未繳交的作業清單 | 純文字；無未繳作業時不呼叫 AI |
| 討論區自動回覆 | `discussionService.addThreadAndTriggerAI` | 討論主題的 `ai_prompt`（為空則不回覆） | 主題標題/內容、附件 PDF、沿 `parent_thread_id` 往上追溯的對話串 | 純文字，`student_id = 'AI'` 寫入 `threads` |
| AI 測驗出題 | `AiQuizService.generateQuestionsFromPdf` | 「嚴格輸出 JSON 的教育 API」 | PDF 前 20 頁文字 | JSON `{ questions: [...] }` |
| AI 測驗即時回饋 | `AiQuizService.submitStudentAnswers` | 該題 `discussionPrompt` | 學生答案 | 純文字，存入 `StudentAnswers.aiFeedback` |

所有 AI 呼叫都是**同步**的（批次評分會逐份、逐題串行呼叫，可能很久）；討論區 AI 失敗時只記 log，使用者留言仍會成功；`homeworkAiService` 會把完整 system prompt、學生作答與 AI 原始回覆 `console.log` 出來。

### 11.3 驗證與授權

- `authMiddleware`：解析 `Authorization: Bearer <token>`，失敗回 401；成功設定 `req.user = { username, role }`。
- `requireRole(...roles)`：`req.user.role` 不在清單回 403。
- `ta` 是課程層級身分（見 [1.1](#11-使用者角色)）：`courseRole` 在帶有課程參數的路由把該課助教的 `req.user.role` 換成 `ta`，所以 `requireRole('teacher','ta')` 的端點助教可用，但只限自己帶的課。作業繳交／AI 自評／AI 解惑（`studentSide = requireRole('student')`）排除助教；其他寫成 `requireRole('student','ta')` 的端點（選課、公告已讀、AI 助教問答、小組）助教在自己帶的課仍可用。
- 沒有任何課程參數可判斷的路由（例如通知）不會換成 `ta`。
- `admin` 只能用 `POST /api/courses`、`/api/courses/all`、`/api/courses/teachers`、`/api/auth/accounts*` 與學生名冊相關端點。

### 11.4 安全機制

- **密碼**：`bcryptjs`（cost 10）雜湊；長度 8～128 字元。管理員建立帳號後 `must_change_password = 1`（`seedAdmin.js` 建立的第一個管理員例外，設 0）；改密碼、重設密碼（代碼或 token）成功後設為 0。
- **Token**：無狀態 JWT，payload `{ sub: username, role }`，效期 `JWT_EXPIRES_IN`（預設 `7d`），沒有 refresh token、沒有撤銷機制，存於 `localStorage`（非 HttpOnly）。
- **忘記密碼（兩套機制）**：
  1. 重設代碼（可用）：`POST /api/auth/forgot-password`，用全站共用的 `PASSWORD_RECOVERY_CODE`。
  2. Email token（未完成）：資料表、Model、Service 都存在，但沒有任何程式碼會產生 token、觸發寄信（見 [auth 模組已知問題](modules/auth.md)）。

已知的安全缺口（`/uploads` 公開、JWT fallback、資源歸屬檢查缺失等）已分散記在各模組的「已知問題」與 [process-issues.md](process-issues.md)，這裡不重複列。

### 11.5 前端目錄與登入狀態處理

```text
frontend/src/
├── main.js / App.vue       # 進入點、全站外框
├── api/client.js           # axios instance + JWT 攔截器 + 401 自動登出
├── router/index.js         # 路由表 + 導覽守衛
├── utils/auth.js           # token 存取、JWT payload 解碼（不驗簽）、mustChangePassword 旗標、課程感知的角色判斷
├── utils/courseRoles.js    # 向後端取得「我在各課的身分」對照表
├── utils/files.js          # getFileUrl / downloadFile / openFileInNewTab
├── components/             # ChatBot.vue（詳見對應模組）+ 未使用的鷹架殘留（見 shared 模組）
└── views/                  # 各頁面，詳見 modules/
```

**localStorage key**：`accessToken`（JWT）、`user`（帳號字串）、`mustChangePassword`（旗標）。登出（`App.vue`）執行 `localStorage.clear()`。

**角色判斷（僅 UI 用途）**：`utils/auth.js` 的 `getAccountRole()`/`getRoleFromToken(courseCode?)`/`getUsernameFromToken()` 直接 base64 解碼 JWT payload，**不驗證簽章**，沒有 token 時回傳 `'student'`。`getRoleFromToken` 在課程頁面會依 `courseRoles` 對照表（記憶體變數，不是 localStorage）把學生換成該課的 `'ta'`。真正的權限由後端 `authMiddleware` + `requireRole` 把關——**前端隱藏按鈕不等於後端會擋**。

**路由守衛**（`router.beforeEach`，async）依序判斷：① 有 token 且 `mustChangePassword` 為真、目標不是 `/change-password`/`/login`/`/profile` → 導向 `/change-password`；② 沒有 token 且目標不是公開頁面（`/login`、`/forgot-password`、`/reset-password`、`/`、`/change-password`）→ 導向 `/login`；③ 學生進課程頁、且「各課身分」對照表未載入或換了課程 → 先 `refreshCourseRoles()`；④ 管理員進 `/dashboard` 轉 `/admin/accounts`、進課程頁一律轉學生名冊；⑤ `meta.requiresTeacher`（teacher/ta）、`meta.requiresAdmin`、`meta.allowRoles` 不符 → 擋下並 alert。

### 11.6 前端 API 呼叫慣例

- 一律使用 `@/api/client.js` 匯出的 `api`，不要自行建立 axios instance。
- 各頁面在 `onMounted` 呼叫 API、把 `res.data` 存入 `ref()`。**沒有快取、沒有全域狀態管理**，同樣的資料（使用者資訊、課程列表）切換頁面時會重打。
- 錯誤處理沒有統一機制，多數頁面是 `try/catch` + `alert(error.response?.data?.message || ...)`。
- 檔案處理：`downloadFile` 用 axios（帶 JWT）取得 blob 後觸發瀏覽器下載；`openFileInNewTab` 直接組完整 URL 開新分頁；兩者都在 `utils/files.js`。注意 `/uploads` 本身不需要驗證，帶 JWT 只是順便（見 11.1、各模組已知問題）。
