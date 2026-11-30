import { OpenAiHelper } from "../utils/openaiHelper.js";
import { CourseAiModel } from "../models/courseAiModel.js";
import { CourseMcpModel } from "../models/courseMcpModel.js";
import { createCourseDataMcpServer } from "../mcp/courseDataMcpServer.js";
import { McpAgentClient } from "../mcp/mcpAgentClient.js";

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

function buildMcpSystemInstruction(course, promptData) {
  const disabledCategories = [];
  if (!promptData.send_announcements) disabledCategories.push("課程公告");
  if (!promptData.send_assignments) disabledCategories.push("作業與子題內容");
  if (!promptData.send_student_info) disabledCategories.push("個人作業繳交狀態與小組資訊");
  if (!promptData.send_grades) disabledCategories.push("個人成績與班級統計");

  const lines = [
    `目前課程：${course.course_name}（課程代碼：${course.course_code}）`,
    `目前伺服器時間（ISO）：${new Date().toISOString()}`,
    "",
    "【課程資料存取規則（MCP 工具）】",
    "1. 你不會預先收到完整課程資料；當學生詢問課程資訊、公告、教材內容、作業、截止日、個人繳交狀況、成績統計、小組、討論區或測驗時，請主動決定並呼叫合適的課程資料工具查詢，只抓取回答該問題所需的資料。",
    "2. 若只需回答一般概念或閒聊，不需要呼叫工具。",
    "3. 嚴禁憑空猜測或編造公告內容、截止時間、成績或教材段落；工具查無資料時請誠實說明。",
    "4. 教材清單可先呼叫 list_course_materials，找到對應的 materialId 後再呼叫 read_course_material 分頁讀取；作業、公告、討論區與測驗亦可先列清單再查詳情。",
    "5. 請使用繁體中文清楚、簡潔回覆。",
  ];

  if (disabledCategories.length > 0) {
    lines.push(
      `6. 授課教師目前未開放 AI 助教存取以下資料類別：${disabledCategories.join("、")}。若學生詢問這些類別的資訊，請禮貌說明老師目前未開放 AI 助教查詢該項資料，請學生直接到課程頁面查看。`,
    );
  }

  return lines.join("\n");
}

export const CourseAiService = {
  async askAssistant(courseCode, studentCode, userMessage, { openAiHelper = OpenAiHelper } = {}) {
    const { course, student } = await CourseMcpModel.findCourseAndStudent(courseCode, studentCode);
    if (!course || !student) {
      throw createHttpError(404, "找不到課程或學生");
    }

    const enrollmentRole = await CourseMcpModel.getActiveEnrollmentRole(course.id, student.id);
    if (!enrollmentRole) {
      throw createHttpError(403, "您尚未修習此課程，無法使用課程 AI 助教");
    }

    const promptData = await CourseAiModel.getPromptsByCourseId(course.id);
    const history = await CourseAiModel.getChatHistory(course.id, student.id, 10);

    const mcpServer = createCourseDataMcpServer({
      courseId: course.id,
      courseCode: course.course_code,
      studentDbId: student.id,
      studentUsername: student.student_id,
      permissions: promptData,
    });

    const messages = [
      {
        role: "system",
        content: promptData.chat_prompt || "你是一位大學課程助教，請用繁體中文友善且準確地回答學生問題。",
      },
      {
        role: "system",
        content: buildMcpSystemInstruction(course, promptData),
      },
      ...history.map((h) => ({ role: h.role, content: h.message })),
      { role: "user", content: userMessage },
    ];

    const { reply, usedTools } = await McpAgentClient.runWithServer({
      mcpServer,
      messages,
      openAiHelper,
    });

    await CourseAiModel.saveMessage(course.id, student.id, "user", userMessage);
    await CourseAiModel.saveMessage(course.id, student.id, "assistant", reply);

    return {
      reply,
      usedTools: usedTools.map((t) => t.name),
    };
  },

  async remindHomework(courseCode, studentCode) {
    const { course, student } = await CourseMcpModel.findCourseAndStudent(courseCode, studentCode);
    if (!course || !student) {
      throw createHttpError(404, "找不到課程或學生");
    }

    const enrollmentRole = await CourseMcpModel.getActiveEnrollmentRole(course.id, student.id);
    if (!enrollmentRole) {
      throw createHttpError(403, "您尚未修習此課程");
    }

    const hws = await CourseMcpModel.getUpcomingUnsubmittedHomeworks(
      course.id,
      course.course_code,
      student.student_id,
    );

    if (hws.length === 0) {
      return "👍 目前沒有未繳的作業！";
    }

    const hwListText = hws
      .map((h) => {
        const typeTag = h.is_group_homework ? "（小組作業）" : "";
        return `• ${h.title}${typeTag}（截止：${new Date(h.deadline).toLocaleString("zh-TW")}）`;
      })
      .join("\n");

    return await OpenAiHelper.chat([
      {
        role: "system",
        content: "你是一位親切的助教，請用繁體中文提醒學生尚未繳交的作業。",
      },
      {
        role: "user",
        content: `以下是學生尚未繳交的作業：\n${hwListText}`,
      },
    ]);
  },
};
