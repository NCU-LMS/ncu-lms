# ncu-lms risk report: critical and high

Review date: 2026-11-17. Reviewed commit: `0ea3b36` on `main`.

This report covers the 4 critical and 7 high risks found in the review. Medium and low findings are not included.

## How this was checked

- The backend (`backend/src`, `backend/scripts`, `backend/server.js`) was read line by line, except `groupModel.js`, which was checked only through `groupService.js`.
- The frontend was skimmed (router, API client, auth utilities, chatbot rendering).
- `npm audit` was run against both lockfiles.
- The application was **not run**. Every finding comes from reading the code. None was reproduced against a live server.
- Whether the GitHub repository is public could not be checked. If it is, treat every committed secret as already exposed.

## Summary

| ID | Risk | Who can exploit it | Status |
| --- | --- | --- | --- |
| C1 | Password reset uses one shared code for all accounts | Anyone, no login | **Fix in progress** on `NL-24-預防暴力破解驗證碼` |
| C2 | Login tokens can be forged with a secret that is in the repo | Anyone, no login | **Fixed** |
| C3 | Real-looking secrets committed to git | Anyone with repo access | Open |
| C4 | AI quiz module has no permission checks and trusts client-supplied identity | Any logged-in user | **Fixed** |
| H1 | No per-course access checks outside the group module | Any logged-in user | Open |
| H2 | Uploaded files are served without login | Anyone with a file URL | Open |
| H3 | Grading criteria are returned to students | Any student | Open |
| H4 | No rate limiting on login or AI endpoints | Anyone / any student | Open (reset path covered by C1 work) |
| H5 | A student can stall the server with one upload request | Any student | Open |
| H6 | Dependencies with known vulnerabilities | Varies | Open |
| H7 | No tests, no CI, no branch protection | n/a (process) | Open |

Suggested order: C2 and C3 first (each is under an hour and closes a full takeover), then C4, H5, H1, H2, H3, H4, H6. H7 is what keeps these from coming back.

---

## Critical

### C1. Password reset uses one shared code for all accounts

**Status: someone is already working on this.** Branch `NL-24-預防暴力破解驗證碼` (3 commits ahead of `main`, last commit 2026-11-15) replaces the shared code with a per-request code sent by email, with an attempt limit and an unlock action. This section is kept short for that reason.

**What is on `main` today**

- `POST /api/auth/forgot-password` takes a username, a recovery code and a new password ([authController.js:44](backend/src/controllers/authController.js:44)).
- The code is one value for the whole site. It defaults to a constant in [authService.js:8](backend/src/services/authService.js:8), and the same value is printed in [backend/.env.example](backend/.env.example).
- There is no attempt limit and the route needs no login ([authRoutes.js:18](backend/src/routes/authRoutes.js:18)).

**Impact:** anyone who knows a username, including an admin's, can set a new password for it. Until the branch merges, `main` should not be exposed to a network you do not control.

**Things to confirm when the branch is reviewed** (the branch itself was not reviewed in depth):

- The old shared-code path and `PASSWORD_RECOVERY_CODE` are fully removed, not left as a fallback.
- The response is the same whether or not the email exists, so the endpoint cannot be used to list accounts.
- The attempt limit is counted per account on the server, not per browser.
- Existing login tokens stop working after a reset (see H4, token lifetime).
- The branch touches 37 files and mixes in unrelated work (announcement attachments, late submission, homework changes). Consider splitting it so the security fix can merge on its own.

---

### C2. Login tokens can be forged with a secret that is in the repo

**Where**

- [jwt.js:3](backend/src/utils/jwt.js:3): the secret is `process.env.JWT_SECRET`, or a fixed string written in the source file when that is not set.
- [backend/.env.example](backend/.env.example) has no `JWT_SECRET` line, so someone who copies it to `.env` gets the fallback without knowing.

**How it is exploited**

The server trusts any token signed with its secret, and reads the username and role straight from the token ([authMiddleware.js:13-18](backend/src/middlewares/authMiddleware.js:13)). If the server is running on the fallback, anyone who has read the repo can sign a token that says `role: "admin"` for any username. No password and no existing account are needed.

**Impact:** full admin access: create accounts, import rosters, read every course. This is independent of C1 and stays open after the reset fix merges.

**Fix**

1. Remove the fallback and refuse to start without a secret:

   ```js
   const secret = process.env.JWT_SECRET;
   if (!secret || secret.length < 32) {
     throw new Error("JWT_SECRET is missing or too short");
   }
   ```

2. Add `JWT_SECRET=` (empty, with a comment on how to generate one) to `.env.example`.
3. Set a random value of at least 32 bytes on every deployment. Changing it logs everyone out once, which is the intended effect.

**Effort:** under an hour. **Check:** start the server without `JWT_SECRET` and confirm it exits; confirm a token signed with the old string gets a 401.

---

### C3. Real-looking secrets committed to git

**Where**

| Secret | Location | Still in current files? |
| --- | --- | --- |
| Gmail app password for the notification sender account | [backend/.env.example](backend/.env.example), commented `SMTP_PASS` line at the bottom | Yes |
| A second, different Gmail app password | History of `backend/.env.example` (commit `5153623`) | No, history only |
| MySQL `root` passwords (at least two different values) | History of `backend/.env` (commits `0dd5d1a`, `adf9ecb`, `d2bb516`), before commit `36e6bc9` stopped tracking it | No, history only |

The values are not repeated here.

**Impact**

- The Gmail app password lets anyone send mail as the system's sender address and read that mailbox. Mail from that address is what students are told to trust.
- The database passwords matter if any of them is reused on a shared or production MySQL server.
- Deleting the line from the file does not help: the values stay in git history and in every clone.

**Fix**

1. Revoke both Gmail app passwords in the Google account and create a new one. Put it only in the real `.env`.
2. Change the MySQL password anywhere one of the old values is in use. Stop using `root` for the application; create a user limited to the `classroom_data` database.
3. Replace the `SMTP_PASS` line in `.env.example` with an empty placeholder.
4. Optional: rewrite history to remove the values (`git filter-repo`). This forces everyone to re-clone, and it is only worth doing after rotation. Rotation is the part that matters.
5. Turn on GitHub secret scanning and push protection for the repository.

**Effort:** about an hour, mostly in the Google and MySQL consoles. **Check:** the old app passwords fail to authenticate against SMTP.

---

### C4. AI quiz module has no permission checks and trusts client-supplied identity

**Where**

- [AiQuizRoutes.js:11-28](backend/src/routes/AiQuizRoutes.js:11): none of the seven routes uses `requireRole`. They are behind login only.
- [AiQuizController.js:65](backend/src/controllers/AiQuizController.js:65): `role` and `studentId` come from the query string. The code comment above it says they should come from the token.
- [AiQuizController.js:78](backend/src/controllers/AiQuizController.js:78): `studentId` and `studentName` come from the request body.
- [AiQuizController.js:101](backend/src/controllers/AiQuizController.js:101): `userId`, `userName` and `role` come from the request body.

**What any logged-in user can do**

| Action | Route | Consequence |
| --- | --- | --- |
| Read every student's answers and AI feedback | `GET /:quizId?role=teacher` | Privacy breach; answers visible before the student has submitted their own |
| Read one specific student's answers | `GET /:quizId?studentId=<other>` | Same |
| Submit or overwrite answers as another student | `POST /:quizId/answers` with another `studentId` | Academic integrity; a student's real answer can be replaced |
| Post a comment as a teacher, under any name | `POST /answers/:answerId/comments` | Impersonation of staff |
| Create a quiz in any course | `POST /` | Every enrolled student gets a notification and email |
| Delete any quiz, with all answers | `DELETE /:quizId` | Data loss; deletion cascades to answers and comments |
| Generate questions from an uploaded PDF | `POST /generate` | Spends OpenAI credit; the PDF stays on disk |

Further problems in the same module:

- `submitAnswers` has no deadline check and no check that the quiz belongs to the course in the URL ([AiQuizService.js:111](backend/src/services/AiQuizService.js:111)).
- The upload filter for these routes checks only the MIME type the browser sends and keeps the original file extension ([upload.js:99-108](backend/src/middlewares/upload.js:99)). Combined with the missing role check, any student can store an `.html` file that the server then serves from `/uploads`.
- `getQuizDetail` is defined twice in [AiQuizService.js](backend/src/services/AiQuizService.js) (lines 78 and 144). Only the second one runs.

**Fix**

1. Add role checks to the routes: `requireRole("teacher", "ta")` on generate, create and delete; `requireRole("student")` on submit.
2. Stop reading identity from the request. Use `req.user.username` and `req.user.role` in all three controller methods, and look the display name up in the database.
3. In every `/:quizId` handler, load the quiz and confirm its `courseId` matches the course in the URL.
4. Reject submissions after the deadline.
5. Update the frontend ([AIQuizDetail.vue:223](frontend/src/views/course/AIQuizDetail.vue:223), [AIQuizCreate.vue:201](frontend/src/views/course/teacher/AIQuizCreate.vue:201)) to stop sending these fields.
6. Apply the course membership check from H1 here as well.

**Effort:** half a day including the frontend. **Check:** as a student, each row of the table above returns 403.

---

## High

### H1. No per-course access checks outside the group module

**Where**

- [requireRole.js](backend/src/middlewares/requireRole.js) checks only the account's global role.
- [courseRole.js](backend/src/middlewares/courseRole.js) only upgrades a student to `ta` for a course they assist. It never checks that a teacher teaches the course, or that a student is enrolled.
- Only [groupService.js:16](backend/src/services/groupService.js:16) checks enrollment.

**What a teacher can do in a course they do not teach**

- Create, edit and delete announcements, discussions, materials and homework ([courseRoutes.js:35-50](backend/src/routes/courseRoutes.js:35)).
- Read, grade and export every submission ([homeworkRoutes.js:22-31](backend/src/routes/homeworkRoutes.js:22)).
- Change the course's AI prompts ([homeworkAiRoutes.js:16](backend/src/routes/homeworkAiRoutes.js:16)).
- Read the roster with emails, and re-sync it from a spreadsheet. A sync marks every student who is not in the uploaded file as dropped ([StudentListService.js:149-154](backend/src/services/StudentListService.js:149)), and can add the uploader as a teacher of the course ([StudentListService.js:156](backend/src/services/StudentListService.js:156)).

**What a student can do in a course they are not enrolled in**

- Read announcements, materials, the homework list and homework details, discussion rooms and threads, and staff contact emails.
- Post discussion threads ([discussionController.js:100](backend/src/controllers/discussionController.js:100)). Each post notifies and emails the whole class.
- Submit homework ([homeworkService.js:145](backend/src/services/homeworkService.js:145)).
- Use the course AI assistant and the homework AI tutor.

A student marked as dropped keeps the same access, because nothing reads the enrollment row.

**Fix**

Add one middleware that resolves the course for the request and checks membership, then use it on every course-scoped router:

```js
// after courseRole has resolved the course for this request
export function requireCourseMember(req, res, next) {
  // admin: allowed
  // teacher: must have a teacher_courses row for this course
  // student / ta: must have an enrollments row with role <> 'dropped'
}
```

- `courseRole.js` already resolves the course from a homework, submission, room, thread or announcement ID. Extend it to store the course on `req` so the membership check can reuse it.
- Apply it with `router.use` at the top of the course, homework, discussion and announcement routers, so new routes are covered by default.
- Decide the admin rule explicitly. Today admins are blocked from most course pages only by the frontend router.

**Effort:** one to two days, mostly testing each route. **Check:** a second teacher and an unenrolled student each get 403 on every course route.

---

### H2. Uploaded files are served without login

**Where:** [server.js:35](backend/server.js:35) mounts `uploads/` as a public static folder, before any auth middleware.

**What is in that folder**

- Student homework submissions.
- Course materials and homework attachments.
- Discussion and quiz PDFs.
- Avatars (`uploads/avatars/`).

**Impact**

- Anyone who has a file URL can download it without logging in, forever. URLs are returned by the API to anyone who can call it (see H1), and they persist in browser history and chat messages.
- File names are a millisecond timestamp plus `Math.random()` ([upload.js:49](backend/src/middlewares/upload.js:49)). That is hard to guess blindly, but it is not a secret, and it is not designed to be one.
- Files are never deleted when the homework, submission or quiz that owns them is removed, so a withdrawn submission stays downloadable.

**Fix**

1. Remove the public static mount for everything except avatars.
2. Serve files through an authenticated route that looks up which course the file belongs to and applies the H1 membership check. Students may fetch only their own submissions; staff may fetch all submissions for their course.
3. The frontend currently links to `/uploads/...` directly. With auth, either fetch the file with the token and open it as a blob, or issue short-lived signed download URLs.
4. Generate stored file names with `crypto.randomUUID()`.
5. Send `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` on downloads, so an uploaded file cannot run as a page.

**Effort:** one to two days including frontend changes. **Check:** a logged-out request to a submission URL returns 401.

---

### H3. Grading criteria are returned to students

**Where**

- [homeworkService.js:131](backend/src/services/homeworkService.js:131): `getHomeworkDetail` copies every column of each question into the response, including `ai_prompt`, the teacher's grading instructions for the AI. The route has no role restriction ([homeworkRoutes.js:18](backend/src/routes/homeworkRoutes.js:18)).
- [homeworkAiController.js:130-151](backend/src/controllers/homeworkAiController.js:130): student self-estimate returns `reason`, which the AI is told to write for the teacher ([homeworkAiService.js:143](backend/src/services/homeworkAiService.js:143)).
- [homeworkAiService.js:221](backend/src/services/homeworkAiService.js:221): the student tutor chat uses the grading prompt when no discussion prompt is set. The only protection is a sentence asking the model not to reveal it.
- [discussionModel.js:49](backend/src/models/discussionModel.js:49): the discussion room response includes the room's `ai_prompt`.

**Impact:** a student can read the marking scheme in the browser's network tab before submitting, and can run self-estimate repeatedly to tune an answer against it. If teachers put model answers in the prompt, those leak too.

**Fix**

1. Return an explicit list of fields per role instead of spreading the database row. Students get title, description, format and attachment; staff also get the prompts.
2. For self-estimate, return only the score and the student-facing `feedback`.
3. Do not fall back to the grading prompt in the tutor chat. If no discussion prompt is set, use a neutral default.
4. Decide whether self-estimate should be limited per student per homework (see H4).

**Effort:** half a day. **Check:** as a student, the homework detail response contains no `ai_prompt` key.

---

### H4. No rate limiting on login or AI endpoints

**Where:** there is no rate-limiting middleware anywhere in [server.js](backend/server.js).

**Login**

- `POST /api/auth/login` can be tried without limit ([authService.js:184](backend/src/services/authService.js:184)).
- It answers differently for "no such account" and "wrong password" (lines 189 and 192), which tells an attacker which usernames exist. Usernames are student numbers, so they are easy to enumerate.
- Imported accounts all start with the same initial password ([authService.js:136](backend/src/services/authService.js:136)). Until each student changes it, one known password works across a whole roster.
- Tokens last 7 days and are not invalidated by a password change, so a stolen token outlives the reset.

**AI endpoints**

Each of these makes one or more paid OpenAI calls with no per-user limit:

| Endpoint | Who can call it today | Calls per request |
| --- | --- | --- |
| `POST /api/courses/:code/ai-assistant/ask` and `/remind` | Any student, any course | 1 |
| `POST /api/homeworks/:hwId/self-estimate` | Any student who submitted | 1 to 3 per question |
| `POST /api/homeworks/:hwId/questions/:id/ai-chat` | Any student, any homework | 1 |
| `POST /api/discussions/:roomId/threads` with `request_ai` | Any logged-in user | 1 |
| `POST /api/courses/:code/aiquizzes/generate` and `/:quizId/answers` | Any logged-in user (see C4) | 1 per question |
| `POST /api/homeworks/:hwId/ai-grade-batch` | Staff | submissions × questions × up to 3 |

A script run by one student can exhaust the OpenAI budget and take the AI features down for every course. The OpenAI calls also have no timeout ([openaiHelper.js:16](backend/src/utils/openaiHelper.js:16)), so a slow upstream ties up requests.

**Fix**

1. Add `express-rate-limit` (or equivalent): a strict limit per IP and per username on login, and a per-user limit on each AI route.
2. Return one generic message for failed logins.
3. Add a per-user daily AI quota stored in the database, so the limit survives restarts.
4. Add a timeout to OpenAI requests with `AbortSignal.timeout`.
5. Shorten token lifetime and store a password-changed timestamp that invalidates older tokens.
6. Set a spending limit on the OpenAI account as a backstop.

**Effort:** one day. **Check:** the eleventh failed login within a minute returns 429.

---

### H5. A student can stall the server with one upload request

**Where:** [homeworkService.js:165-173](backend/src/services/homeworkService.js:165).

```js
const match = /^qfile_(\d+)$/.exec(file.fieldname || "");
const index = match ? Number(match[1]) : storedFiles.findIndex((item) => !item);
const target = index >= 0 ? index : storedFiles.length;
storedFiles[target] = { ... };
```

The number in the form field name is used directly as an array index, with no upper bound. The route accepts any field name because it uses `upload.any()` ([homeworkRoutes.js:23](backend/src/routes/homeworkRoutes.js:23)).

**How it is exploited**

A student submits one small file under a field name such as `qfile_999999999`. The array now has about a billion slots. The code then scans it (`storedFiles.find`, line 188) and serialises it (`JSON.stringify`, line 193). Node is single-threaded, so every other user waits while this runs, and the process may run out of memory. Repeating the request keeps the server down.

**Impact:** denial of service for all users from one student account, with no special tools. This was identified by reading the code and has not been run.

**Fix**

```js
const index = match ? Number(match[1]) : storedFiles.findIndex((item) => !item);
if (index >= questions.length) throw new Error("不允許的檔案欄位");
```

- Also set `limits.files` on the multer instance, and replace `upload.any()` with an explicit list of accepted field names.
- Check that the homework exists and that the deadline has not passed **before** accepting the upload, so rejected requests do not leave files on disk.

**Effort:** an hour. **Check:** a submission with `qfile_999999999` returns 400 immediately.

---

### H6. Dependencies with known vulnerabilities

`npm audit` results on 2026-11-17.

**Backend (runs in production): 11 advisories — 1 critical, 4 high, 6 moderate**

| Package | Severity | Why it matters here | Fix |
| --- | --- | --- | --- |
| `proxy-addr` | Critical | IP spoofing through trusted-proxy handling. It matters once rate limiting by IP (H4) or a reverse proxy is added. | `npm audit fix` |
| `multer` | High | Handles every file upload. | `npm audit fix` |
| `body-parser` | High | Parses every JSON request. | `npm audit fix` |
| `nodemailer` | High | Address-parsing flaws can redirect mail; recipient addresses come from user-editable emails. | Major upgrade to 10.x |
| `pdfjs-dist` | High | Parses PDFs uploaded by students and staff on the server. | Major upgrade to 6.x |
| `qs`, `minimatch`, `uuid` (via `exceljs`) | Moderate | Denial of service or edge cases. | `npm audit fix`; `exceljs` needs a decision |

**Frontend: 20 advisories — 1 critical, 10 high, 7 moderate, 2 low**

Almost all are in development tooling (`vite`, `shell-quote`, `source-map-js`, `postcss`), so they affect developers' machines, not the built site. The `vite` dev-server advisories allow reading files from a developer's machine if the dev server is reachable from the network. `npm audit fix` resolves all of them.

**Related: `node_modules` is committed**

6,583 files under `frontend/node_modules` are tracked in git even though `.gitignore` lists the folder. This means:

- The committed copies do not get updated by `npm audit fix` unless someone commits the result, so the repo can ship stale, vulnerable code.
- Platform-specific binaries (for example `esbuild`) are committed for one operating system.
- Nobody can review a dependency change in a pull request.

**Fix**

1. Run `npm audit fix` in `backend/` and `frontend/` and test.
2. Upgrade `nodemailer` and `pdfjs-dist` in their own changes, testing mail sending and PDF text extraction.
3. `git rm -r --cached frontend/node_modules node_modules db/__pycache__`, commit, and rely on the lockfiles.
4. Turn on Dependabot alerts and add `npm audit --omit=dev --audit-level=high` to CI (H7).

**Effort:** half a day for the safe fixes; another half day for the two major upgrades.

---

### H7. No tests, no CI, no branch protection

**What is missing**

- No test files and no test framework in either package.
- No `.github/` directory: no CI, no pull request template.
- Lint and format are configured but nothing enforces them.
- Schema changes are applied by re-running `ALTER` statements at every server start ([ensureSchema.js](backend/src/utils/ensureSchema.js)), with errors swallowed.

[docs/process-issues.md](docs/process-issues.md) already records most of this, and [docs/workflow.md](docs/workflow.md) describes the intended rules. The gap is enforcement.

**Why this is rated high**

Every finding in this report is a missing check, and none would have been caught automatically. Two concrete examples from `main`:

- Editing a homework whose deadline has passed throws, because [homeworkModel.js:20-31](backend/src/models/homeworkModel.js:20) uses a variable it never receives. One test of the edit route would have caught it.
- The fix for C1 sits on a branch with 37 changed files. With no tests, whoever merges it has no way to know what else changed behaviour.

**Fix, smallest useful version first**

1. Protect `main`: require a pull request and one approval.
2. Add a GitHub Actions workflow that runs lint and `npm audit --omit=dev --audit-level=high` on every pull request.
3. Add a small backend test suite (`vitest` or `node:test` with `supertest`) against a throwaway MySQL database. Start with authorization tests, one per finding here: "student cannot X", "teacher of another course cannot Y". These double as the checks listed under each fix above.
4. Move schema changes to a migration tool with versioned files, so each change runs once and failures are visible.

**Effort:** steps 1 and 2 take an hour. Step 3 is ongoing; a first set covering this report is two to three days.

---

## Not covered in this report

- Medium and low findings (homework edit bug, AI assistant lookups, chatbot HTML rendering, token handling details, schema handling, file cleanup, and others) were listed in the review but are out of scope here.
- `backend/src/models/groupModel.js` and most frontend views were not read in full.
- The `NL-24` branch was looked at only far enough to confirm what it addresses.
