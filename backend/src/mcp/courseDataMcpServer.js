import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { CourseMcpModel } from "../models/courseMcpModel.js";
import { PdfHelper } from "../utils/pdfHelper.js";

const TEXT_FILE_EXTS = new Set([".txt", ".md", ".csv"]);
const MAX_TEXT_FILE_CHARS = 12000;
const MAX_ATTACHMENT_EXTRACT_COUNT = 2;

function toJsonToolResult(payload) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

function toErrorToolResult(message) {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ error: message }),
      },
    ],
  };
}

function formatDateTime(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toISOString();
}

function truncateText(text, maxChars = 1500) {
  if (!text) return "";
  const str = String(text);
  if (str.length <= maxChars) return str;
  return `${str.slice(0, maxChars)}…（已截斷，共 ${str.length} 字）`;
}

function parseAttachmentsJson(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && (item.file_name || item.file_path))
      .map((item) => ({
        fileName: item.file_name || path.basename(item.file_path || "附件"),
        filePath: item.file_path || "",
      }));
  } catch {
    return [];
  }
}

function getFileExtension(fileName = "", filePath = "") {
  const ext = path.extname(fileName || filePath || "").toLowerCase();
  return ext;
}

function isReadableMaterialFile(fileName = "", filePath = "") {
  const ext = getFileExtension(fileName, filePath);
  return ext === ".pdf" || TEXT_FILE_EXTS.has(ext);
}

function readUploadedTextFile(filePath, offset = 0, maxChars = MAX_TEXT_FILE_CHARS) {
  if (!filePath || !PdfHelper.isPathInsideUploads(filePath)) {
    return { exists: false, text: "", totalChars: 0, truncated: false };
  }
  const fullPath = PdfHelper.resolveFilePath(filePath);
  if (!fullPath || !fs.existsSync(fullPath)) {
    return { exists: false, text: "", totalChars: 0, truncated: false };
  }
  const content = fs.readFileSync(fullPath, "utf8");
  const safeOffset = Math.min(Math.max(Math.trunc(Number(offset)) || 0, 0), content.length);
  const safeMax = Math.min(Math.max(Math.trunc(Number(maxChars)) || MAX_TEXT_FILE_CHARS, 500), 20000);
  const slice = content.slice(safeOffset, safeOffset + safeMax);
  return {
    exists: true,
    text: slice,
    offset: safeOffset,
    nextOffset: safeOffset + slice.length < content.length ? safeOffset + slice.length : null,
    totalChars: content.length,
    truncated: safeOffset + slice.length < content.length,
  };
}

async function extractAttachmentExcerpts(attachments, maxPages = 5) {
  const excerpts = [];
  for (const att of attachments.slice(0, MAX_ATTACHMENT_EXTRACT_COUNT)) {
    const ext = getFileExtension(att.fileName, att.filePath);
    if (ext === ".pdf" && att.filePath) {
      const pdf = await PdfHelper.extractTextPages(att.filePath, {
        startPage: 1,
        maxPages,
        maxChars: 6000,
      });
      excerpts.push({
        fileName: att.fileName,
        totalPages: pdf.totalPages,
        extractedPages: pdf.totalPages ? `${pdf.startPage}-${pdf.endPage}` : "0",
        truncated: pdf.truncated,
        content: pdf.text || "（無法擷取文字或檔案為空）",
      });
    } else if (TEXT_FILE_EXTS.has(ext) && att.filePath) {
      const txt = readUploadedTextFile(att.filePath, 0, 6000);
      excerpts.push({
        fileName: att.fileName,
        truncated: txt.truncated,
        content: txt.exists ? txt.text : "（檔案不存在）",
      });
    } else {
      excerpts.push({
        fileName: att.fileName,
        content: "（非 PDF 或純文字格式，未擷取內文）",
      });
    }
  }
  return excerpts;
}

/**
 * 將討論串發言者去識別化，避免將學生真實姓名或學號送往外部 AI。
 */
function anonymizeDiscussionThreads(threads) {
  const studentAliasMap = new Map();
  let studentCounter = 0;

  return threads.map((thread) => {
    let authorLabel = "學生";
    if (thread.author_role === "ai") {
      authorLabel = "AI 助教";
    } else if (thread.author_role === "teacher") {
      authorLabel = "授課教師";
    } else if (thread.author_role === "ta") {
      authorLabel = "課程助教";
    } else {
      const key = String(thread.author_key || thread.id);
      if (!studentAliasMap.has(key)) {
        studentCounter += 1;
        studentAliasMap.set(key, `同學 #${studentCounter}`);
      }
      authorLabel = studentAliasMap.get(key);
    }

    return {
      threadId: thread.id,
      parentThreadId: thread.parent_thread_id,
      author: authorLabel,
      role: thread.author_role,
      content: truncateText(thread.content, 1500),
      createdAt: formatDateTime(thread.created_at),
    };
  });
}

/**
 * 建立綁定「單一已驗證課程與學生上下文」的標準 MCP Server。
 * 所有工具的課程與使用者識別皆來自伺服端閉包 context，不接受模型自行指定，
 * 並依據教師於 course_ai_prompts 設定的開關動態註冊對應工具。
 */
export function createCourseDataMcpServer(context) {
  const {
    courseId,
    courseCode,
    studentDbId,
    studentUsername,
    permissions = {},
    model = CourseMcpModel,
  } = context;

  const perms = {
    announcements: Boolean(permissions.send_announcements),
    assignments: Boolean(permissions.send_assignments),
    studentInfo: Boolean(permissions.send_student_info),
    grades: Boolean(permissions.send_grades),
  };

  const server = new McpServer(
    {
      name: "eeclass-course-data-mcp",
      version: "1.0.0",
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  // 1. 課程總覽（一律開放）
  server.registerTool(
    "get_course_overview",
    {
      title: "取得課程總覽",
      description:
        "取得本課程基本資訊（名稱、代碼、學年度、簡介、教師與助教名單）、各項課程資源數量，以及教師目前開放 AI 助教存取的資料權限。",
      annotations: { readOnlyHint: true },
    },
    async () => {
      const overview = await model.getCourseOverview(courseId, courseCode);
      if (!overview.course) {
        return toErrorToolResult("找不到課程資料");
      }
      return toJsonToolResult({
        courseCode: overview.course.course_code,
        courseName: overview.course.course_name,
        academicYear: overview.course.academic_year || null,
        description: overview.course.description || "",
        teachers: overview.teachers,
        tas: overview.tas,
        resourceCounts: overview.counts,
        enabledDataPermissions: {
          announcements: perms.announcements,
          assignments: perms.assignments,
          studentInfo: perms.studentInfo,
          grades: perms.grades,
        },
      });
    },
  );

  // 2. 課程教材清單與內容讀取（一律開放）
  server.registerTool(
    "list_course_materials",
    {
      title: "列出課程教材",
      description:
        "列出本課程已上傳的教材檔案清單，可依檔名關鍵字篩選。若需要查看教材詳細內容，請先呼叫此工具取得 materialId，再呼叫 read_course_material。",
      inputSchema: z.object({
        keyword: z.string().max(100).optional().describe("可選：篩選教材檔名的關鍵字"),
        limit: z.number().int().min(1).max(50).optional().describe("回傳筆數上限，預設 20"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ keyword, limit }) => {
      const rows = await model.listMaterials(courseCode, { keyword, limit });
      return toJsonToolResult({
        totalReturned: rows.length,
        materials: rows.map((m) => ({
          materialId: m.id,
          fileName: m.file_name,
          fileType: getFileExtension(m.file_name, m.file_path) || "unknown",
          canReadText: isReadableMaterialFile(m.file_name, m.file_path),
          uploadedAt: formatDateTime(m.created_at),
        })),
      });
    },
  );

  server.registerTool(
    "read_course_material",
    {
      title: "讀取課程教材內容",
      description:
        "讀取本課程指定教材（materialId）的文字內容。支援 PDF（可用 startPage 與 pageCount 分頁閱讀）與純文字檔（txt/md/csv）。",
      inputSchema: z.object({
        materialId: z.number().int().positive().describe("教材 ID（由 list_course_materials 取得）"),
        startPage: z
          .number()
          .int()
          .min(1)
          .optional()
          .describe("僅適用 PDF：起始頁碼（從 1 開始），預設 1"),
        pageCount: z
          .number()
          .int()
          .min(1)
          .max(15)
          .optional()
          .describe("僅適用 PDF：本次讀取頁數，預設 6，最多 15"),
        charOffset: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("僅適用純文字檔：起始字元位移，預設 0"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ materialId, startPage = 1, pageCount = 6, charOffset = 0 }) => {
      const material = await model.getMaterialById(courseCode, materialId);
      if (!material) {
        return toErrorToolResult("找不到此課程的指定教材");
      }

      const ext = getFileExtension(material.file_name, material.file_path);
      if (ext === ".pdf") {
        const pdf = await PdfHelper.extractTextPages(material.file_path, {
          startPage,
          maxPages: pageCount,
          maxChars: MAX_TEXT_FILE_CHARS,
        });
        if (!pdf.exists) {
          return toErrorToolResult("教材實體檔案不存在");
        }
        return toJsonToolResult({
          materialId: material.id,
          fileName: material.file_name,
          fileType: "pdf",
          totalPages: pdf.totalPages,
          startPage: pdf.startPage,
          endPage: pdf.endPage,
          truncated: pdf.truncated,
          nextStartPage: pdf.endPage < pdf.totalPages ? pdf.endPage + 1 : null,
          content: pdf.text || "（此頁範圍沒有可擷取的文字，可能是掃描圖檔）",
        });
      }

      if (TEXT_FILE_EXTS.has(ext)) {
        const txt = readUploadedTextFile(material.file_path, charOffset, MAX_TEXT_FILE_CHARS);
        if (!txt.exists) {
          return toErrorToolResult("教材實體檔案不存在");
        }
        return toJsonToolResult({
          materialId: material.id,
          fileName: material.file_name,
          fileType: ext.slice(1),
          totalChars: txt.totalChars,
          offset: txt.offset,
          nextOffset: txt.nextOffset,
          truncated: txt.truncated,
          content: txt.text,
        });
      }

      return toJsonToolResult({
        materialId: material.id,
        fileName: material.file_name,
        fileType: ext || "unknown",
        readable: false,
        message: "此檔案格式目前不支援直接擷取文字內容（僅支援 PDF 與 txt/md/csv）。",
      });
    },
  );

  // 3. 課程討論區（一律開放；留言作者已去識別化）
  server.registerTool(
    "list_discussions",
    {
      title: "列出課程討論區主題",
      description: "列出本課程的討論區主題清單，可依關鍵字搜尋標題或內容。",
      inputSchema: z.object({
        keyword: z.string().max(100).optional().describe("可選：搜尋討論標題或內文的關鍵字"),
        limit: z.number().int().min(1).max(40).optional().describe("回傳筆數上限，預設 15"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ keyword, limit }) => {
      const rows = await model.listDiscussions(courseId, { keyword, limit });
      return toJsonToolResult({
        totalReturned: rows.length,
        discussions: rows.map((r) => ({
          roomId: r.id,
          title: r.title,
          contentPreview: truncateText(r.content, 200),
          hasPdfAttachment: Boolean(r.file_path),
          threadCount: Number(r.thread_count || 0),
          createdAt: formatDateTime(r.created_at),
        })),
      });
    },
  );

  server.registerTool(
    "get_discussion_detail",
    {
      title: "取得討論主題詳情與留言",
      description:
        "讀取指定討論主題（roomId）的完整說明與匿名化後的近期留言串，並可選擇擷取主題 PDF 附件文字。",
      inputSchema: z.object({
        roomId: z.number().int().positive().describe("討論主題 ID（由 list_discussions 取得）"),
        threadLimit: z.number().int().min(1).max(60).optional().describe("最多讀取幾則最新留言，預設 30"),
        includeAttachmentText: z
          .boolean()
          .optional()
          .describe("是否擷取主題附件 PDF 文字（預設 false）"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ roomId, threadLimit = 30, includeAttachmentText = false }) => {
      const detail = await model.getDiscussionDetail(courseId, roomId, { threadLimit });
      if (!detail) {
        return toErrorToolResult("找不到此課程的指定討論主題");
      }

      let attachmentExcerpt = null;
      if (includeAttachmentText && detail.room.file_path) {
        const pdf = await PdfHelper.extractTextPages(detail.room.file_path, {
          startPage: 1,
          maxPages: 6,
          maxChars: 8000,
        });
        attachmentExcerpt = {
          totalPages: pdf.totalPages,
          extractedPages: pdf.totalPages ? `${pdf.startPage}-${pdf.endPage}` : "0",
          truncated: pdf.truncated,
          content: pdf.text || "（無法擷取附件文字）",
        };
      }

      return toJsonToolResult({
        roomId: detail.room.id,
        title: detail.room.title,
        content: truncateText(detail.room.content, 4000),
        hasPdfAttachment: Boolean(detail.room.file_path),
        attachmentExcerpt,
        createdAt: formatDateTime(detail.room.created_at),
        threads: anonymizeDiscussionThreads(detail.threads),
      });
    },
  );

  // 4. 課程 AI 測驗（一律開放；若開學生資訊可附帶本人作答狀況）
  server.registerTool(
    "list_quizzes",
    {
      title: "列出課程測驗",
      description: "列出本課程的 AI 測驗清單（標題、截止時間、題數）。",
      inputSchema: z.object({
        limit: z.number().int().min(1).max(40).optional().describe("回傳筆數上限，預設 15"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ limit }) => {
      const rows = await model.listQuizzes(courseCode, { limit });
      return toJsonToolResult({
        totalReturned: rows.length,
        quizzes: rows.map((q) => ({
          quizId: q.id,
          title: q.title,
          deadline: formatDateTime(q.deadline),
          questionCount: Number(q.question_count || 0),
          createdAt: formatDateTime(q.createdAt),
        })),
      });
    },
  );

  server.registerTool(
    "get_quiz_detail",
    {
      title: "取得測驗題目詳情",
      description: "讀取指定測驗（quizId）的題目內容；若教師有開放學生資訊，會附帶目前學生本人的作答狀態與 AI 回饋。",
      inputSchema: z.object({
        quizId: z.string().min(1).max(64).describe("測驗 ID（由 list_quizzes 取得）"),
      }),
      annotations: { readOnlyHint: true },
    },
    async ({ quizId }) => {
      const detail = await model.getQuizDetail(
        courseCode,
        quizId,
        studentUsername,
        perms.studentInfo,
      );
      if (!detail) {
        return toErrorToolResult("找不到此課程的指定測驗");
      }

      const answerByQuestionId = new Map();
      for (const ans of detail.studentAnswers) {
        if (!answerByQuestionId.has(ans.questionId)) {
          answerByQuestionId.set(ans.questionId, ans);
        }
      }

      return toJsonToolResult({
        quizId: detail.quiz.id,
        title: detail.quiz.title,
        deadline: formatDateTime(detail.quiz.deadline),
        createdAt: formatDateTime(detail.quiz.createdAt),
        questions: detail.questions.map((q, idx) => {
          const base = {
            order: idx + 1,
            questionText: q.questionText,
          };
          if (perms.studentInfo) {
            const ans = answerByQuestionId.get(q.id);
            base.myAnswerStatus = ans
              ? {
                  answered: true,
                  submittedAt: formatDateTime(ans.submitTime),
                  answerPreview: truncateText(ans.answerText, 600),
                  aiFeedback: truncateText(ans.aiFeedback, 1000),
                }
              : { answered: false };
          }
          return base;
        }),
      });
    },
  );

  // 5. 公告工具（受 send_announcements 控制）
  if (perms.announcements) {
    server.registerTool(
      "list_announcements",
      {
        title: "列出課程公告",
        description:
          "查詢本課程的公告列表（置頂優先、依最新時間排序），支援關鍵字搜尋或只看未讀公告。",
        inputSchema: z.object({
          keyword: z.string().max(100).optional().describe("可選：搜尋公告標題或內容的關鍵字"),
          onlyUnread: z.boolean().optional().describe("可選：是否只列出目前學生尚未閱讀的公告"),
          limit: z.number().int().min(1).max(30).optional().describe("回傳筆數上限，預設 10"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ keyword, onlyUnread, limit }) => {
        const rows = await model.listAnnouncements(courseId, studentDbId, {
          keyword,
          onlyUnread,
          limit,
        });
        return toJsonToolResult({
          totalReturned: rows.length,
          announcements: rows.map((a) => {
            const attachments = parseAttachmentsJson(a.attachments_json);
            return {
              announcementId: a.id,
              title: a.title,
              content: truncateText(a.content, 1200),
              isPinned: Boolean(a.is_pinned),
              isRead: Boolean(a.is_read),
              attachmentNames: attachments.map((att) => att.fileName),
              createdAt: formatDateTime(a.created_at),
            };
          }),
        });
      },
    );

    server.registerTool(
      "get_announcement_detail",
      {
        title: "取得公告詳情",
        description: "讀取指定公告（announcementId）完整內文與附件，並可選擇擷取公告 PDF 附件文字。",
        inputSchema: z.object({
          announcementId: z.number().int().positive().describe("公告 ID（由 list_announcements 取得）"),
          includeAttachmentText: z
            .boolean()
            .optional()
            .describe("是否擷取公告附件（PDF/文字）內容，預設 false"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ announcementId, includeAttachmentText = false }) => {
        const ann = await model.getAnnouncementById(courseId, announcementId);
        if (!ann) {
          return toErrorToolResult("找不到此課程的指定公告");
        }
        const attachments = parseAttachmentsJson(ann.attachments_json);
        const attachmentExcerpts = includeAttachmentText
          ? await extractAttachmentExcerpts(attachments, 5)
          : undefined;

        return toJsonToolResult({
          announcementId: ann.id,
          title: ann.title,
          content: truncateText(ann.content, 5000),
          isPinned: Boolean(ann.is_pinned),
          createdAt: formatDateTime(ann.created_at),
          attachments: attachments.map((att) => att.fileName),
          attachmentExcerpts,
        });
      },
    );
  }

  // 6. 作業工具（受 send_assignments 控制）
  if (perms.assignments) {
    server.registerTool(
      "list_homeworks",
      {
        title: "列出課程作業",
        description: "查詢本課程的作業清單（標題、截止時間、是否為小組作業、是否允許補交），可篩選未截止或關鍵字。",
        inputSchema: z.object({
          keyword: z.string().max(100).optional().describe("可選：搜尋作業標題或說明的關鍵字"),
          onlyUpcoming: z.boolean().optional().describe("可選：是否只列出尚未截止或無截止日的作業"),
          limit: z.number().int().min(1).max(50).optional().describe("回傳筆數上限，預設 20"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ keyword, onlyUpcoming, limit }) => {
        const rows = await model.listHomeworks(courseCode, { keyword, onlyUpcoming, limit });
        return toJsonToolResult({
          totalReturned: rows.length,
          homeworks: rows.map((hw) => ({
            homeworkId: hw.id,
            title: hw.title,
            descriptionPreview: truncateText(hw.description, 300),
            deadline: formatDateTime(hw.deadline),
            isGroupHomework: Boolean(hw.is_group_homework),
            allowLateSubmission: Boolean(hw.allow_late_submission),
            attachmentCount: parseAttachmentsJson(hw.attachments_json).length,
          })),
        });
      },
    );

    server.registerTool(
      "get_homework_detail",
      {
        title: "取得作業詳細說明與子題",
        description:
          "讀取指定作業（homeworkId）的完整說明、所有子題內容與作答格式，並可選擇擷取作業 PDF 附件內容。",
        inputSchema: z.object({
          homeworkId: z.number().int().positive().describe("作業 ID（由 list_homeworks 取得）"),
          includeAttachmentText: z
            .boolean()
            .optional()
            .describe("是否擷取作業 PDF/文字附件內容，預設 false"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ homeworkId, includeAttachmentText = false }) => {
        const detail = await model.getHomeworkDetail(courseCode, homeworkId);
        if (!detail) {
          return toErrorToolResult("找不到此課程的指定作業");
        }
        const attachments = parseAttachmentsJson(detail.homework.attachments_json);
        const attachmentExcerpts = includeAttachmentText
          ? await extractAttachmentExcerpts(attachments, 6)
          : undefined;

        return toJsonToolResult({
          homeworkId: detail.homework.id,
          title: detail.homework.title,
          description: truncateText(detail.homework.description, 4000),
          deadline: formatDateTime(detail.homework.deadline),
          isGroupHomework: Boolean(detail.homework.is_group_homework),
          allowLateSubmission: Boolean(detail.homework.allow_late_submission),
          attachments: attachments.map((att) => att.fileName),
          attachmentExcerpts,
          questions: detail.questions.map((q) => ({
            questionOrder: q.question_order,
            title: q.title,
            description: truncateText(q.description, 2000),
            answerFormat: q.answer_format,
          })),
        });
      },
    );
  }

  // 7. 學生個人學習狀態工具（受 send_student_info 控制；去識別化，不含姓名/學號/Email）
  if (perms.studentInfo) {
    server.registerTool(
      "get_my_homework_status",
      {
        title: "查詢我的作業繳交狀態",
        description:
          "查詢目前提問學生在本課程所有作業的繳交狀況（已繳交／未繳交、繳交時間、是否遲交、是否已批改，包含個人與小組作業）。",
        inputSchema: z.object({
          onlyUnsubmitted: z.boolean().optional().describe("可選：是否只列出尚未繳交的作業"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ onlyUnsubmitted = false }) => {
        const rows = await model.getStudentHomeworkStatus(courseId, courseCode, studentUsername);
        const now = Date.now();
        const items = rows
          .filter((r) => (!onlyUnsubmitted ? true : !r.is_submitted))
          .map((r) => {
            const deadlineMs = r.deadline ? new Date(r.deadline).getTime() : null;
            return {
              homeworkId: r.homework_id,
              title: r.title,
              deadline: formatDateTime(r.deadline),
              isPastDeadline: deadlineMs != null ? deadlineMs < now : false,
              isGroupHomework: Boolean(r.is_group_homework),
              allowLateSubmission: Boolean(r.allow_late_submission),
              isSubmitted: Boolean(r.is_submitted),
              submittedAt: formatDateTime(r.submitted_at),
              isLate: Boolean(r.is_late),
              isGraded: Boolean(r.graded_at),
              submittedGroupName: r.submitted_group_name || null,
            };
          });

        return toJsonToolResult({
          summary: {
            total: items.length,
            submitted: items.filter((i) => i.isSubmitted).length,
            unsubmitted: items.filter((i) => !i.isSubmitted).length,
          },
          homeworks: items,
        });
      },
    );

    server.registerTool(
      "get_my_groups",
      {
        title: "查詢我加入的課程小組",
        description: "查詢目前提問學生在本課程加入的小組名單、是否為組長、組員人數與招募狀態。",
        annotations: { readOnlyHint: true },
      },
      async () => {
        const groups = await model.getStudentGroups(courseId, studentUsername);
        return toJsonToolResult({
          groupCount: groups.length,
          groups: groups.map((g) => ({
            groupId: g.id,
            name: g.name,
            isLeader: Boolean(g.is_leader),
            memberCount: Number(g.member_count || 0),
            recruitmentEnabled: Boolean(g.recruitment_enabled),
            recruitmentMessage: g.recruitment_message || "",
          })),
        });
      },
    );
  }

  // 8. 成績與班級統計工具（受 send_grades 控制）
  if (perms.grades) {
    server.registerTool(
      "get_my_grades_and_stats",
      {
        title: "查詢我的作業成績與班級統計",
        description:
          "查詢目前提問學生在本課程的作業成績、教師評語，以及該作業的全班統計數據（平均、最高分、最低分、繳交人數、已批改人數）。",
        inputSchema: z.object({
          homeworkId: z
            .number()
            .int()
            .positive()
            .optional()
            .describe("可選：指定單一作業 ID；未指定時回傳所有作業成績與統計"),
        }),
        annotations: { readOnlyHint: true },
      },
      async ({ homeworkId }) => {
        const rows = await model.getStudentGradesWithStats(
          courseId,
          courseCode,
          studentUsername,
          homeworkId ?? null,
        );
        return toJsonToolResult({
          totalHomeworks: rows.length,
          records: rows.map((r) => ({
            homeworkId: r.homework_id,
            title: r.title,
            deadline: formatDateTime(r.deadline),
            isGroupHomework: Boolean(r.is_group_homework),
            myStatus: {
              isSubmitted: Boolean(r.is_submitted),
              score: r.score ?? null,
              feedback: r.feedback || null,
              submittedAt: formatDateTime(r.submitted_at),
              gradedAt: formatDateTime(r.graded_at),
            },
            classStats: {
              averageScore: r.avg_score != null ? Number(Number(r.avg_score).toFixed(2)) : null,
              maxScore: r.max_score != null ? Number(r.max_score) : null,
              minScore: r.min_score != null ? Number(r.min_score) : null,
              submittedCount: Number(r.submitted_count || 0),
              gradedCount: Number(r.graded_count || 0),
            },
          })),
        });
      },
    );
  }

  return server;
}
