import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createCourseDataMcpServer } from "../src/mcp/courseDataMcpServer.js";
import { McpAgentClient } from "../src/mcp/mcpAgentClient.js";
import courseAiRoutes from "../src/routes/courseAiRoutes.js";
import { CourseMcpModel } from "../src/models/courseMcpModel.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsDir = path.resolve(__dirname, "../uploads");

function createStubModel(overrides = {}) {
  return {
    async getCourseOverview() {
      return {
        course: {
          id: 1,
          course_code: "CS101",
          course_name: "計算機概論",
          description: "基礎課程",
          academic_year: "114-1",
        },
        teachers: ["王教授"],
        tas: ["陳助教"],
        counts: {
          announcements: 2,
          materials: 1,
          homeworks: 2,
          discussions: 1,
          quizzes: 1,
        },
      };
    },
    async listMaterials() {
      return [
        {
          id: 10,
          file_name: "week1-notes.md",
          file_path: "/uploads/__mcp_test_material.md",
          created_at: new Date("2026-10-01T08:00:00Z"),
        },
      ];
    },
    async getMaterialById(_courseCode, materialId) {
      if (materialId === 10) {
        return {
          id: 10,
          file_name: "week1-notes.md",
          file_path: "/uploads/__mcp_test_material.md",
          created_at: new Date("2026-10-01T08:00:00Z"),
        };
      }
      if (materialId === 99) {
        return {
          id: 99,
          file_name: "escape.txt",
          file_path: "../.env",
          created_at: new Date("2026-10-01T08:00:00Z"),
        };
      }
      return null;
    },
    async listAnnouncements() {
      return [
        {
          id: 5,
          title: "期中考範圍公告",
          content: "第 1 到 5 章",
          is_pinned: 1,
          is_read: 0,
          attachments_json: "[]",
          created_at: new Date("2026-10-10T09:00:00Z"),
        },
      ];
    },
    async getAnnouncementById() {
      return {
        id: 5,
        title: "期中考範圍公告",
        content: "第 1 到 5 章，開書考。",
        is_pinned: 1,
        attachments_json: "[]",
        created_at: new Date("2026-10-10T09:00:00Z"),
      };
    },
    async listHomeworks() {
      return [
        {
          id: 21,
          title: "作業一：演算法分析",
          description: "請分析時間複雜度",
          deadline: new Date("2026-12-15T15:59:00Z"),
          is_group_homework: 0,
          allow_late_submission: 1,
          attachments_json: "[]",
        },
      ];
    },
    async getHomeworkDetail(_courseCode, hwId) {
      if (hwId !== 21) return null;
      return {
        homework: {
          id: 21,
          title: "作業一：演算法分析",
          description: "請分析時間複雜度",
          deadline: new Date("2026-12-15T15:59:00Z"),
          is_group_homework: 0,
          allow_late_submission: 1,
          attachments_json: "[]",
        },
        questions: [
          {
            id: 101,
            question_order: 1,
            title: "證明 Merge Sort 為 O(n log n)",
            description: "使用 Master Theorem",
            answer_format: "text",
          },
        ],
      };
    },
    async getStudentHomeworkStatus() {
      return [
        {
          homework_id: 21,
          title: "作業一：演算法分析",
          deadline: new Date("2026-12-15T15:59:00Z"),
          is_group_homework: 0,
          allow_late_submission: 1,
          submission_id: null,
          is_submitted: 0,
          submitted_at: null,
          graded_at: null,
          is_late: 0,
          submitted_group_name: null,
        },
      ];
    },
    async getStudentGroups() {
      return [
        {
          id: 3,
          name: "第1組",
          is_leader: 1,
          member_count: 3,
          recruitment_enabled: 0,
          recruitment_message: "",
        },
      ];
    },
    async getStudentGradesWithStats() {
      return [
        {
          homework_id: 21,
          title: "作業一：演算法分析",
          deadline: new Date("2026-12-15T15:59:00Z"),
          is_group_homework: 0,
          is_submitted: 1,
          score: "92",
          feedback: "推導清楚",
          submitted_at: new Date("2026-12-10T10:00:00Z"),
          graded_at: new Date("2026-12-12T10:00:00Z"),
          avg_score: 84.5,
          max_score: 98,
          min_score: 60,
          submitted_count: 35,
          graded_count: 35,
        },
      ];
    },
    async listDiscussions() {
      return [
        {
          id: 7,
          title: "關於遞迴複雜度",
          content: "大家怎麼解這題？",
          file_path: null,
          thread_count: 3,
          created_at: new Date("2026-10-12T10:00:00Z"),
        },
      ];
    },
    async getDiscussionDetail() {
      return {
        room: {
          id: 7,
          title: "關於遞迴複雜度",
          content: "大家怎麼解這題？",
          file_path: null,
          created_at: new Date("2026-10-12T10:00:00Z"),
        },
        threads: [
          {
            id: 1,
            parent_thread_id: null,
            author_key: "1001",
            author_role: "student",
            content: "我用遞迴樹展開",
            created_at: new Date("2026-10-12T11:00:00Z"),
          },
          {
            id: 2,
            parent_thread_id: 1,
            author_key: "AI",
            author_role: "ai",
            content: "很好的方法！",
            created_at: new Date("2026-10-12T11:01:00Z"),
          },
          {
            id: 3,
            parent_thread_id: 1,
            author_key: "2001",
            author_role: "teacher",
            content: "也可以套 Master Theorem",
            created_at: new Date("2026-10-12T11:05:00Z"),
          },
        ],
      };
    },
    async listQuizzes() {
      return [
        {
          id: "quiz-uuid-1",
          title: "第一週隨堂測驗",
          deadline: new Date("2026-10-20T12:00:00Z"),
          question_count: 2,
          createdAt: new Date("2026-10-05T08:00:00Z"),
        },
      ];
    },
    async getQuizDetail() {
      return {
        quiz: {
          id: "quiz-uuid-1",
          title: "第一週隨堂測驗",
          deadline: new Date("2026-10-20T12:00:00Z"),
          createdAt: new Date("2026-10-05T08:00:00Z"),
        },
        questions: [{ id: "q-1", questionText: "何謂 Big-O？" }],
        studentAnswers: [],
      };
    },
    ...overrides,
  };
}

async function listToolsWithPermissions(permissions, model = createStubModel()) {
  const mcpServer = createCourseDataMcpServer({
    courseId: 1,
    courseCode: "CS101",
    studentDbId: 42,
    studentUsername: "112502001",
    permissions,
    model,
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });

  try {
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools } = await client.listTools();
    return tools;
  } finally {
    await Promise.allSettled([client.close(), mcpServer.close()]);
  }
}

test("依教師權限開關動態註冊 MCP 工具", async () => {
  const minimalTools = await listToolsWithPermissions({
    send_announcements: false,
    send_assignments: false,
    send_student_info: false,
    send_grades: false,
  });
  const minimalNames = minimalTools.map((t) => t.name).sort();
  assert.deepEqual(minimalNames, [
    "get_course_overview",
    "get_discussion_detail",
    "get_quiz_detail",
    "list_course_materials",
    "list_discussions",
    "list_quizzes",
    "read_course_material",
  ]);

  const fullTools = await listToolsWithPermissions({
    send_announcements: true,
    send_assignments: true,
    send_student_info: true,
    send_grades: true,
  });
  const fullNames = fullTools.map((t) => t.name);
  for (const required of [
    "list_announcements",
    "get_announcement_detail",
    "list_homeworks",
    "get_homework_detail",
    "get_my_homework_status",
    "get_my_groups",
    "get_my_grades_and_stats",
  ]) {
    assert.ok(fullNames.includes(required), `缺少工具：${required}`);
  }
});

test("討論區工具對學生作者去識別化，且教材讀取拒絕越界路徑", async () => {
  fs.mkdirSync(uploadsDir, { recursive: true });
  const testFile = path.join(uploadsDir, "__mcp_test_material.md");
  fs.writeFileSync(testFile, "# 第一週講義\n本週介紹時間複雜度與漸近符號。", "utf8");

  const mcpServer = createCourseDataMcpServer({
    courseId: 1,
    courseCode: "CS101",
    studentDbId: 42,
    studentUsername: "112502001",
    permissions: {
      send_announcements: true,
      send_assignments: true,
      send_student_info: true,
      send_grades: true,
    },
    model: createStubModel(),
  });

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" }, { capabilities: {} });

  try {
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);

    // 1. 驗證討論區匿名化
    const discussionRes = await client.callTool({
      name: "get_discussion_detail",
      arguments: { roomId: 7 },
    });
    const discussionData = JSON.parse(discussionRes.content[0].text);
    assert.equal(discussionData.threads[0].author, "同學 #1");
    assert.equal(discussionData.threads[1].author, "AI 助教");
    assert.equal(discussionData.threads[2].author, "授課教師");
    assert.ok(!discussionRes.content[0].text.includes("1001"));

    // 2. 驗證教材讀取（uploads 內合法檔案）
    const materialRes = await client.callTool({
      name: "read_course_material",
      arguments: { materialId: 10 },
    });
    const materialData = JSON.parse(materialRes.content[0].text);
    assert.equal(materialData.fileType, "md");
    assert.match(materialData.content, /時間複雜度/);

    // 3. 驗證拒絕路徑遍歷（uploads 外檔案）
    const escapeRes = await client.callTool({
      name: "read_course_material",
      arguments: { materialId: 99 },
    });
    assert.equal(escapeRes.isError, true);
  } finally {
    await Promise.allSettled([client.close(), mcpServer.close()]);
    if (fs.existsSync(testFile)) fs.unlinkSync(testFile);
  }
});

test("McpAgentClient 能讓 AI 自主決定多輪呼叫 MCP 工具並產出最終回答", async () => {
  const mcpServer = createCourseDataMcpServer({
    courseId: 1,
    courseCode: "CS101",
    studentDbId: 42,
    studentUsername: "112502001",
    permissions: {
      send_announcements: true,
      send_assignments: true,
      send_student_info: true,
      send_grades: true,
    },
    model: createStubModel(),
  });

  let callCount = 0;
  const capturedCalls = [];
  const fakeOpenAi = {
    async chatCompletion(messages, options) {
      callCount += 1;
      capturedCalls.push({ messagesCount: messages.length, toolCount: options.tools?.length || 0 });

      if (callCount === 1) {
        // 驗證所有轉換後的 OpenAI tool schema 格式正確且不含 $schema
        for (const tool of options.tools) {
          assert.equal(tool.type, "function");
          assert.equal(tool.function.parameters.type, "object");
          assert.equal(tool.function.parameters.$schema, undefined);
          assert.equal(typeof tool.function.parameters.properties, "object");
        }
        return {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_1",
              type: "function",
              function: {
                name: "list_homeworks",
                arguments: JSON.stringify({ onlyUpcoming: true }),
              },
            },
          ],
        };
      }
      if (callCount === 2) {
        const lastMsg = messages[messages.length - 1];
        assert.equal(lastMsg.role, "tool");
        assert.equal(lastMsg.tool_call_id, "call_1");
        assert.match(lastMsg.content, /作業一：演算法分析/);

        return {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_2",
              type: "function",
              function: {
                name: "get_homework_detail",
                arguments: JSON.stringify({ homeworkId: 21 }),
              },
            },
          ],
        };
      }

      const lastMsg = messages[messages.length - 1];
      assert.equal(lastMsg.role, "tool");
      assert.match(lastMsg.content, /Master Theorem/);
      return {
        role: "assistant",
        content: "作業一為「演算法分析」，第一題要求使用 Master Theorem 證明 Merge Sort 為 O(n log n)。",
      };
    },
  };

  const result = await McpAgentClient.runWithServer({
    mcpServer,
    messages: [
      { role: "system", content: "你是課程助教" },
      { role: "user", content: "作業一第一題要做什麼？" },
    ],
    openAiHelper: fakeOpenAi,
  });

  assert.equal(callCount, 3);
  assert.ok(capturedCalls[0].toolCount >= 14);
  assert.deepEqual(
    result.usedTools.map((t) => t.name),
    ["list_homeworks", "get_homework_detail"],
  );
  assert.match(result.reply, /Master Theorem/);
});

test("McpAgentClient 在工具參數 JSON 無效或達輪次上限時能安全收斂", async () => {
  const mcpServer = createCourseDataMcpServer({
    courseId: 1,
    courseCode: "CS101",
    studentDbId: 42,
    studentUsername: "112502001",
    permissions: { send_assignments: true },
    model: createStubModel(),
  });

  let callCount = 0;
  const fakeOpenAi = {
    async chatCompletion(messages, options) {
      callCount += 1;
      if (callCount === 1) {
        // 驗證所有轉換後的 OpenAI tool schema 格式正確且不含 $schema
        for (const tool of options.tools) {
          assert.equal(tool.type, "function");
          assert.equal(tool.function.parameters.type, "object");
          assert.equal(tool.function.parameters.$schema, undefined);
          assert.equal(typeof tool.function.parameters.properties, "object");
        }
        return {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "bad_call",
              type: "function",
              function: {
                name: "list_homeworks",
                arguments: "{invalid-json",
              },
            },
          ],
        };
      }
      // maxToolRounds=1 後應進入無 tools 的最終收斂呼叫
      assert.equal(options.tools, undefined);
      const toolErrMsg = messages.find((m) => m.role === "tool" && m.tool_call_id === "bad_call");
      assert.ok(toolErrMsg);
      assert.match(toolErrMsg.content, /JSON/);
      return {
        role: "assistant",
        content: "已統整目前可用資訊回覆。",
      };
    },
  };

  const result = await McpAgentClient.runWithServer({
    mcpServer,
    messages: [{ role: "user", content: "幫我查作業" }],
    maxToolRounds: 1,
    openAiHelper: fakeOpenAi,
  });

  assert.equal(result.usedTools[0].isError, true);
  assert.equal(result.reply, "已統整目前可用資訊回覆。");
});

async function invokeCourseAiAsk({ user, routeCourseCode, body }) {
  const app = express();
  app.use((req, _res, next) => {
    req.user = { ...user };
    req.body = body;
    next();
  });
  app.use("/api/courses/:courseCode", courseAiRoutes);

  const req = new http.IncomingMessage(null);
  req.method = "POST";
  req.url = `/api/courses/${encodeURIComponent(routeCourseCode)}/ai-assistant/ask`;
  req.headers = { "content-type": "application/json" };

  const res = new http.ServerResponse(req);
  const chunks = [];

  return await new Promise((resolve, reject) => {
    res.write = (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    };
    res.end = (chunk) => {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const rawText = Buffer.concat(chunks).toString("utf8");
      try {
        resolve({
          status: res.statusCode,
          data: rawText ? JSON.parse(rawText) : {},
        });
      } catch (err) {
        reject(err);
      }
      return res;
    };

    app(req, res, reject);
  });
}

test("POST /ai-assistant/ask 驗證未修課／已退選學生回傳 403", async (t) => {
  // Given 課程與學生存在，但學生尚未選修該課程（或已退選，getActiveEnrollmentRole 回傳 null）
  t.mock.method(CourseMcpModel, "findCourseAndStudent", async (courseCode, studentCode) => ({
    course: { id: 99, course_code: courseCode, course_name: "未修課程" },
    student: { id: 42, name: "測試學生", student_id: studentCode },
  }));
  t.mock.method(CourseMcpModel, "getActiveEnrollmentRole", async () => null);

  // When 該學生呼叫未修課程的 AI 助教問答端點
  const res = await invokeCourseAiAsk({
    user: { username: "student02", role: "student" },
    routeCourseCode: "OTHER202",
    body: {
      courseCode: "OTHER202",
      studentCode: "student02",
      userMessage: "這門課有什麼公告？",
    },
  });

  // Then 回傳 403 與未修課錯誤訊息
  assert.equal(res.status, 403);
  assert.equal(res.data.message, "您尚未修習此課程，無法使用課程 AI 助教");
});

test("POST /ai-assistant/ask 驗證冒用他人學號回傳 403", async () => {
  // Given 已登入學生 student02
  // When 請求 body 夾帶其他人的 studentCode
  const res = await invokeCourseAiAsk({
    user: { username: "student02", role: "student" },
    routeCourseCode: "CS101",
    body: {
      courseCode: "CS101",
      studentCode: "student99",
      userMessage: "幫我查成績",
    },
  });

  // Then 回傳 403 權限不足
  assert.equal(res.status, 403);
  assert.equal(res.data.message, "權限不足");
});

test("POST /ai-assistant/ask 驗證路由與 body 課程代碼不一致回傳 403", async () => {
  // Given 已登入學生 student02
  // When 路由 courseCode 與 body courseCode 不一致
  const res = await invokeCourseAiAsk({
    user: { username: "student02", role: "student" },
    routeCourseCode: "CS101",
    body: {
      courseCode: "CS202",
      studentCode: "student02",
      userMessage: "這門課有什麼作業？",
    },
  });

  // Then 回傳 403 課程代碼不符
  assert.equal(res.status, 403);
  assert.equal(res.data.message, "課程代碼不符，拒絕存取");
});

test("POST /ai-assistant/ask 驗證空白問題回傳 400", async () => {
  // Given 已登入學生 student02
  // When 傳入僅含空白字元的 userMessage
  const res = await invokeCourseAiAsk({
    user: { username: "student02", role: "student" },
    routeCourseCode: "CS101",
    body: {
      courseCode: "CS101",
      studentCode: "student02",
      userMessage: "   ",
    },
  });

  // Then 回傳 400 請輸入問題內容
  assert.equal(res.status, 400);
  assert.equal(res.data.message, "請輸入問題內容");
});
