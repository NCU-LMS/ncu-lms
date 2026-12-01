import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getAiDeploymentMode, isCloudAiTarget } from "../src/utils/openaiHelper.js";
import { AiPrivacyService } from "../src/services/aiPrivacyService.js";

function createMocks() {
  const accounts = [
    { id: 1, username: "112502501", role: "student" },
    { id: 2, username: "112502502", role: "student" },
    { id: 3, username: "112502503", role: "student" },
    { id: 20, username: "prof_lin", role: "teacher" },
  ];
  const students = [
    { id: 1, name: "王小明", student_id: "112502501" },
    { id: 2, name: "陳小華", student_id: "112502502" },
    { id: 3, name: "林大強", student_id: "112502503" },
  ];
  const teachers = [{ id: 1, name: "林老師", teacher_id: "prof_lin" }];
  let dbCalls = 0;

  return {
    getDbCalls: () => dbCalls,
    authModel: {
      async findAccountByUsername(username) {
        dbCalls += 1;
        return accounts.find((a) => a.username === username) || null;
      },
      async findAccountById(id) {
        dbCalls += 1;
        return accounts.find((a) => a.id === id) || null;
      },
      async getStudentById(studentId) {
        dbCalls += 1;
        return students.find((s) => s.student_id === studentId) || null;
      },
      async getTeacherById(teacherId) {
        dbCalls += 1;
        return teachers.find((t) => t.teacher_id === teacherId) || null;
      },
    },
    groupModel: {
      async getGroupMembers() {
        dbCalls += 1;
        return [
          { student_id: "112502501", name: "王小明" },
          { student_id: "112502502", name: "陳小華" },
        ];
      },
      async getTeammatesByStudent() {
        dbCalls += 1;
        return [
          { student_id: "112502501", name: "王小明" },
          { student_id: "112502502", name: "陳小華" },
        ];
      },
    },
    courseModel: {
      async findCourseByCode(code) {
        dbCalls += 1;
        return code === "CS101" ? { id: 100, course_code: "CS101" } : null;
      },
      async getClassmatesByStudent() {
        dbCalls += 1;
        return students.map((s) => ({ student_id: s.student_id, name: s.name, role: "student" }));
      },
      async getCourseTeachers() {
        dbCalls += 1;
        return teachers;
      },
    },
  };
}

describe("OpenAiHelper 雲端／地端 AI 部署模式判斷", () => {
  it("未設定時預設為 cloud；設定 local 或單次覆寫為 local 時不視為上雲", () => {
    const prev = process.env.AI_DEPLOYMENT_MODE;
    try {
      delete process.env.AI_DEPLOYMENT_MODE;
      assert.equal(getAiDeploymentMode(), "cloud");
      assert.equal(isCloudAiTarget(), true);

      process.env.AI_DEPLOYMENT_MODE = "local";
      assert.equal(getAiDeploymentMode(), "local");
      assert.equal(isCloudAiTarget(), false);
      assert.equal(isCloudAiTarget({ deploymentMode: "cloud" }), true);

      process.env.AI_DEPLOYMENT_MODE = "cloud";
      assert.equal(isCloudAiTarget({ deploymentMode: "local" }), false);
      assert.equal(isCloudAiTarget({ isCloudAi: false }), false);
    } finally {
      if (prev === undefined) delete process.env.AI_DEPLOYMENT_MODE;
      else process.env.AI_DEPLOYMENT_MODE = prev;
    }
  });
});

describe("AiPrivacyService 雲端去識別化與地端直通閘道", () => {
  it("地端 AI 模式下略過去識別化且不觸發任何資料庫查詢", async () => {
    // Given 本次請求指定為地端 AI（deploymentMode: 'local'）
    const mocks = createMocks();
    const raw = "王小明（112502501），信箱 112502501@cc.ncu.edu.tw，手機 0912-345-678，身分證 A123456789";

    // When 建立 sanitizer 並處理文字與對話
    const sanitizer = await AiPrivacyService.createSanitizer(
      { accountIdentifier: "112502501", courseCode: "CS101", groupMembers: true, deidentifyClassmates: true },
      { ...mocks, deploymentMode: "local" },
    );

    // Then 維持原文且不查資料庫
    assert.equal(sanitizer.enabled, false);
    assert.equal(mocks.getDbCalls(), 0);
    assert.equal(sanitizer.sanitize(raw, { containsSensitiveData: true }), raw);
    const msgs = [{ role: "user", content: raw }];
    assert.deepEqual(sanitizer.sanitizeMessages(msgs), msgs);
  });

  it("老師上傳資料（createTeacherContentSanitizer）不匿名化教師姓名與帳號，但會遮蔽班上同學資料", async () => {
    // Given 老師撰寫的公告或作業說明包含教師署名、學生範例姓名與敏感資料
    const mocks = createMocks();
    const text = "授課教師林老師 (prof_lin) 公告：請林大強（112502503）補交，聯絡 0912-345-678。";

    // When 使用 createTeacherContentSanitizer（未勾選敏感資料）
    const sanitizerNoSensitive = await AiPrivacyService.createTeacherContentSanitizer(
      { courseCode: "CS101", containsSensitiveData: false },
      { ...mocks, deploymentMode: "cloud" },
    );
    assert.equal(
      sanitizerNoSensitive.sanitize(text),
      "授課教師林老師 (prof_lin) 公告：請[姓名]（[學號]）補交，聯絡 0912-345-678。",
    );

    // When 勾選含敏感資料
    assert.equal(
      sanitizerNoSensitive.sanitize(text, { containsSensitiveData: true }),
      "授課教師林老師 (prof_lin) 公告：請[姓名]（[學號]）補交，聯絡 [手機號碼]。",
    );
  });

  it("預設排除教師帳號，即使 accountIdentifier 包含教師也不會將老師匿名化", async () => {
    // Given 討論串同時有教師與學生參與
    const mocks = createMocks();
    const sanitizer = await AiPrivacyService.createSanitizer(
      {
        accountIdentifier: ["prof_lin", "112502501"],
        courseCode: "CS101",
        deidentifyClassmates: false,
      },
      { ...mocks, deploymentMode: "cloud" },
    );

    // Then 學生王小明被匿名化，林老師與 prof_lin 保持原樣
    assert.equal(
      sanitizer.sanitize("林老師 (prof_lin) 回覆王小明 (112502501)"),
      "林老師 (prof_lin) 回覆[姓名] ([學號])",
    );
  });

  it("雲端 AI 模式下依單一活動 deidentifyClassmates 與敏感資料旗標決定遮蔽範圍", async () => {
    // Given 此作業未開啟同學去識別化（deidentifyClassmates = false）
    const mocksOff = createMocks();
    const text =
      "組長王小明，組員陳小華，他組林大強，信箱 114302059@cc.ncu.edu.tw，手機 0912-345-678，身分證 A123456789，學號 114302059";

    const sanitizerOff = await AiPrivacyService.createSanitizer(
      {
        accountIdentifier: "112502501",
        courseCode: "CS101",
        groupId: 1,
        groupMembers: true,
        deidentifyClassmates: false,
      },
      { ...mocksOff, deploymentMode: "cloud" },
    );

    // When 繳交未勾選含敏感資料
    // Then 僅遮蔽本人與組員，不遮蔽他組同學與四種正則敏感資料
    assert.equal(
      sanitizerOff.sanitize(text, { containsSensitiveData: false }),
      "組長[姓名]，組員[姓名]，他組林大強，信箱 114302059@cc.ncu.edu.tw，手機 0912-345-678，身分證 A123456789，學號 114302059",
    );

    // When 繳交勾選含敏感資料
    // Then 啟用 Email、台灣手機、身分證字號與中央大學學號正則遮蔽
    assert.equal(
      sanitizerOff.sanitize(text, { containsSensitiveData: true }),
      "組長[姓名]，組員[姓名]，他組林大強，信箱 [信箱]，手機 [手機號碼]，身分證 [身分證字號]，學號 [學號]",
    );

    // Given 此作業（或 AI 測驗／討論主題）開啟同學去識別化（deidentifyClassmates = true）
    const mocksOn = createMocks();
    const sanitizerOn = await AiPrivacyService.createSanitizer(
      {
        accountIdentifier: "112502501",
        courseCode: "CS101",
        deidentifyClassmates: true,
      },
      { ...mocksOn, deploymentMode: "cloud" },
    );

    // Then 同課程同學林大強也一併匿名化
    assert.equal(
      sanitizerOn.sanitize("王小明互評林大強的報告"),
      "[姓名]互評[姓名]的報告",
    );
  });
});
