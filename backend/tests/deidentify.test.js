import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLACEHOLDERS,
  DEFAULT_PATTERN_OPTIONS,
  DEFAULT_SCOPE_OPTIONS,
  createPseudonymSession,
  isValidTwNationalId,
  isValidNcuStudentId,
  deidentifyText,
  deidentifyTextWithReport,
  resolveAccountIdentity,
  resolveScopedIdentities,
  deidentifyTextForAccount,
  deidentifyTextForAccountWithReport,
} from "../src/utils/deidentify.js";

function createMockAuthModel({ accounts = [], students = [], teachers = [], admins = [] } = {}) {
  return {
    async findAccountByUsername(username) {
      return accounts.find((a) => a.username === username) || null;
    },
    async findAccountById(accountId) {
      return accounts.find((a) => a.id === accountId) || null;
    },
    async getStudentById(studentId) {
      return students.find((s) => s.student_id === studentId) || null;
    },
    async getTeacherById(teacherId) {
      return teachers.find((t) => t.teacher_id === teacherId) || null;
    },
    async getAdminById(adminId) {
      return admins.find((a) => a.admin_id === adminId) || null;
    },
  };
}

function createMockGroupModel({ memberships = [], students = [] } = {}) {
  const nameOf = (studentId) => students.find((s) => s.student_id === studentId)?.name || null;
  return {
    async getGroupMembers(groupId, courseId = null) {
      return memberships
        .filter((m) => m.group_id === groupId && (courseId == null || m.course_id === courseId))
        .map((m) => ({
          student_id: m.student_id,
          name: nameOf(m.student_id),
          group_id: m.group_id,
          course_id: m.course_id,
        }));
    },
    async getTeammatesByStudent(studentId, courseId = null) {
      const myGroups = memberships.filter(
        (m) => m.student_id === studentId && (courseId == null || m.course_id === courseId),
      );
      const groupKeys = new Set(myGroups.map((g) => `${g.course_id}:${g.group_id}`));
      const seen = new Set();
      const result = [];
      for (const m of memberships) {
        if (!groupKeys.has(`${m.course_id}:${m.group_id}`)) continue;
        if (seen.has(m.student_id)) continue;
        seen.add(m.student_id);
        result.push({ student_id: m.student_id, name: nameOf(m.student_id) });
      }
      return result;
    },
  };
}

function createMockCourseModel({ courses = [], enrollments = [], students = [], teachers = [], teacherCourses = [] } = {}) {
  const studentByDbId = (id) => students.find((s) => s.id === id) || null;
  const studentByUsername = (username) => students.find((s) => s.student_id === username) || null;
  return {
    async findCourseByCode(courseCode) {
      return courses.find((c) => c.course_code === courseCode) || null;
    },
    async getClassmatesByStudent(studentUsername, { courseId = null, includeDropped = false } = {}) {
      let targetCourseIds;
      if (courseId != null) {
        targetCourseIds = new Set([courseId]);
      } else {
        const self = studentByUsername(studentUsername);
        if (!self) return [];
        targetCourseIds = new Set(
          enrollments
            .filter((e) => e.student_id === self.id && (e.role || "student") !== "dropped")
            .map((e) => e.course_id),
        );
      }
      const seen = new Set();
      const rows = [];
      for (const e of enrollments) {
        if (!targetCourseIds.has(e.course_id)) continue;
        const role = e.role || "student";
        if (!includeDropped && role === "dropped") continue;
        const stu = studentByDbId(e.student_id);
        if (!stu || seen.has(stu.student_id)) continue;
        seen.add(stu.student_id);
        rows.push({ student_id: stu.student_id, name: stu.name, role });
      }
      return rows;
    },
    async getCourseTeachers(courseId) {
      return teacherCourses
        .filter((tc) => tc.course_id === courseId)
        .map((tc) => teachers.find((t) => t.id === tc.teacher_id))
        .filter(Boolean);
    },
    async getCourseTeachersByStudent(studentUsername, courseId = null) {
      if (courseId != null) return this.getCourseTeachers(courseId);
      const self = studentByUsername(studentUsername);
      if (!self) return [];
      const activeCourseIds = new Set(
        enrollments
          .filter((e) => e.student_id === self.id && (e.role || "student") !== "dropped")
          .map((e) => e.course_id),
      );
      const seen = new Set();
      const rows = [];
      for (const tc of teacherCourses) {
        if (!activeCourseIds.has(tc.course_id)) continue;
        const t = teachers.find((item) => item.id === tc.teacher_id);
        if (!t || seen.has(t.teacher_id)) continue;
        seen.add(t.teacher_id);
        rows.push(t);
      }
      return rows;
    },
  };
}

describe("deidentifyText / deidentifyTextWithReport（帳號姓名與學號）", () => {
  it("將文字中的中文姓名與學號匿名化為預設佔位符", () => {
    // Given 一份含有學生姓名與學號的作業內容
    const text = "作業報告\n姓名：王小明\n學號：112502501\n王小明認為這題的解法如下（檔案 112502501_hw1.pdf）。";
    const identity = { name: "王小明", studentId: "112502501" };

    // When 執行去識別化
    const report = deidentifyTextWithReport(text, identity);

    // Then 姓名與學號皆被替換且回傳正確統計次數
    assert.equal(
      report.text,
      "作業報告\n姓名：[姓名]\n學號：[學號]\n[姓名]認為這題的解法如下（檔案 [學號]_hw1.pdf）。",
    );
    assert.equal(report.masked, true);
    assert.deepEqual(report.counts, {
      name: 2,
      studentId: 2,
      email: 0,
      twPhone: 0,
      twNationalId: 0,
      ncuStudentId: 0,
    });
    assert.equal(deidentifyText(text, identity), report.text);
  });

  it("相容 PDF 擷取常見的字元空白、全形空白、全形數字與連字號格式", () => {
    // Given PDF 擷取後出現字元間空格、全形數字與連字號
    const text = [
      "姓名：王 小 明",
      "全形空白：王　小　明",
      "全形學號：１１２５０２５０１",
      "空白學號：112 502 501",
      "連字號學號：112-502-501",
      "信箱含學號：s112502501@cc.ncu.edu.tw",
    ].join("\n");

    // When 執行去識別化（未開啟 email 正則）
    const result = deidentifyText(text, { name: "王小明", student_id: "112502501" });

    // Then 各種變體都被匿名化
    assert.equal(
      result,
      [
        "姓名：[姓名]",
        "全形空白：[姓名]",
        "全形學號：[學號]",
        "空白學號：[學號]",
        "連字號學號：[學號]",
        "信箱含學號：s[學號]@cc.ncu.edu.tw",
      ].join("\n"),
    );
  });

  it("不跨換行誤配中文姓名，也不誤傷更長數字中的學號片段", () => {
    // Given 跨換行的兩個字與更長的數字序列
    const text = "這是森林\n小明也在這裡；訂單編號 202611250250199 不應被遮蔽。";

    // When 執行去識別化
    const result = deidentifyText(text, { name: "林小明", studentId: "112502501" });

    // Then 原文保持不變
    assert.equal(result, text);
  });

  it("正確處理英文姓名大小寫、多重空白與單字邊界，避免誤傷一般英文單字", () => {
    // Given 含有英文姓名、大小寫變體與近似單字的文本
    const text = "Author: john   doe (JOHN DOE). Note: John Does not apply. Student Li uses Linux and List.";

    // When 同時針對兩位英文姓名帳號去識別化
    const result = deidentifyText(text, [
      { name: "John Doe", studentId: "S112502501" },
      { name: "Li", studentId: "stu1" },
    ]);

    // Then 完整英文姓名被替換，John Does / Linux / List 不被誤傷
    assert.equal(
      result,
      "Author: [姓名] ([姓名]). Note: John Does not apply. Student [姓名] uses Linux and List.",
    );
  });

  it("正確處理英數混合帳號、email 型帳號與含正規表示式特殊字元的姓名", () => {
    // Given 帳號為 email 或英數混合，且姓名含括號與句點
    const text = "聯絡 Dr. Chen (NCU)，帳號 ALICE.CHEN@cc.ncu.edu.tw，備份檔 S112502501_v2.pdf，但 s1125025010 不應被改。";

    // When 執行去識別化
    const result = deidentifyText(text, [
      { name: "Dr. Chen (NCU)", username: "alice.chen@cc.ncu.edu.tw" },
      { studentId: "S112502501" },
    ]);

    // Then 特殊字元正常比對，且不會誤傷更長英數識別碼
    assert.equal(
      result,
      "聯絡 [姓名]，帳號 [學號]，備份檔 [學號]_v2.pdf，但 s1125025010 不應被改。",
    );
  });

  it("單次掃描避免已替換的佔位符被其他規則重複替換", () => {
    // Given 帳號姓名恰好包含佔位符文字
    const text = "姓名：學號，編號：112502501";

    // When 執行去識別化
    const result = deidentifyText(text, { name: "學號", studentId: "112502501" });

    // Then 輸出為 [姓名] 與 [學號]，不會變成 [[姓名]]
    assert.equal(result, "姓名：[姓名]，編號：[學號]");
  });

  it("長規則優先比對，避免較短姓名截斷較長姓名", () => {
    // Given 同組兩位成員姓名有前綴重疊
    const text = "組員：王小明、王小";

    // When 以陣列執行去識別化
    const result = deidentifyText(text, [
      { name: "王小", studentId: "112502501" },
      { name: "王小明", studentId: "112502502" },
    ]);

    // Then 兩位姓名皆完整匿名化，不留殘字
    assert.equal(result, "組員：[姓名]、[姓名]");
  });

  it("支援自訂佔位符與空文字安全回傳", () => {
    // Given 預設常數與空值輸入
    assert.equal(DEFAULT_PLACEHOLDERS.name, "[姓名]");
    assert.equal(DEFAULT_PLACEHOLDERS.studentId, "[學號]");
    assert.equal(DEFAULT_PATTERN_OPTIONS.email, false);
    assert.equal(DEFAULT_SCOPE_OPTIONS.groupMembers, false);
    assert.equal(deidentifyText("", { name: "王小明", studentId: "112502501" }), "");
    assert.equal(deidentifyText(null, { name: "王小明", studentId: "112502501" }), "");

    // When 使用自訂佔位符
    const result = deidentifyText("王小明 (112502501)", { name: "王小明", studentId: "112502501" }, {
      placeholders: { name: "<REDACTED_NAME>", studentId: "<REDACTED_ID>" },
    });

    // Then 套用自訂佔位符
    assert.equal(result, "<REDACTED_NAME> (<REDACTED_ID>)");
  });

  it("預設略過長度小於 2 的單字元姓名，避免破壞整篇文章", () => {
    // Given 異常的單字元姓名
    const text = "這是一段正常作業內容，一二三。";

    // When 以預設設定執行去識別化
    const report = deidentifyTextWithReport(text, { name: "一" });

    // Then 不會把文章中的「一」全部替換
    assert.equal(report.text, text);
    assert.equal(report.masked, false);
  });

  it("輸入非字串內容時明確拋出 TypeError", () => {
    // Given 非字串的輸入內容
    // When 呼叫 deidentifyText
    // Then 拋出 TypeError
    assert.throws(() => deidentifyText(12345, { name: "王小明" }), TypeError);
  });
});

describe("可開關的敏感資料正則化搜尋（Email / 台灣手機 / 身分證字號 / 中央大學學號）", () => {
  it("預設所有正則敏感資料搜尋為關閉，可逐項獨立開啟", () => {
    // Given 包含四種敏感資料的文字
    const text = "聯絡：alice@cc.ncu.edu.tw，電話 0912-345-678，身分證 A123456789，學號 114302059";

    // When 未開啟 patterns
    assert.equal(deidentifyText(text, null), text);

    // When 僅開啟 email
    assert.equal(
      deidentifyText(text, null, { patterns: { email: true } }),
      "聯絡：[信箱]，電話 0912-345-678，身分證 A123456789，學號 114302059",
    );

    // When 僅開啟 twPhone
    assert.equal(
      deidentifyText(text, null, { patterns: { twPhone: true } }),
      "聯絡：alice@cc.ncu.edu.tw，電話 [手機號碼]，身分證 A123456789，學號 114302059",
    );

    // When 僅開啟 twNationalId
    assert.equal(
      deidentifyText(text, null, { patterns: { twNationalId: true } }),
      "聯絡：alice@cc.ncu.edu.tw，電話 0912-345-678，身分證 [身分證字號]，學號 114302059",
    );

    // When 僅開啟 ncuStudentId
    assert.equal(
      deidentifyText(text, null, { patterns: { ncuStudentId: true } }),
      "聯絡：alice@cc.ncu.edu.tw，電話 0912-345-678，身分證 A123456789，學號 [學號]",
    );
  });

  it("支援 patterns: true 一次開啟所有規則，且 Email 優先於內含學號避免殘留網域", () => {
    // Given 學生信箱前綴即為本人學號，且同時含手機、身分證與另一位中央大學學號
    const text =
      "作者王小明（112502501），信箱 112502501@cc.ncu.edu.tw，手機 +886-912-345-678，身分證 B120863158，夥伴學號 114302059。";

    // When 以本人身分搭配 patterns: true 執行去識別化
    const report = deidentifyTextWithReport(
      text,
      { name: "王小明", studentId: "112502501" },
      { patterns: true },
    );

    // Then 整段信箱被替換為 [信箱]，且各類別統計正確
    assert.equal(
      report.text,
      "作者[姓名]（[學號]），信箱 [信箱]，手機 [手機號碼]，身分證 [身分證字號]，夥伴學號 [學號]。",
    );
    assert.deepEqual(report.counts, {
      name: 1,
      studentId: 1,
      email: 1,
      twPhone: 1,
      twNationalId: 1,
      ncuStudentId: 1,
    });
  });

  it("正確辨識多種台灣手機格式（含 +886 與全形），且不誤傷市話或過長數字", () => {
    // Given 多種台灣手機寫法與非手機號碼
    const text = [
      "a: 0912345678",
      "b: 0912-345-678",
      "c: 0912 345 678",
      "d: ０９１２－３４５－６７８",
      "e: +886912345678",
      "f: (+886) 0912-345-678",
      "g: 886-912-345-678",
      "市話: 02-2345-6789",
      "過長: 09123456789",
    ].join("\n");

    // When 開啟 twPhone
    const report = deidentifyTextWithReport(text, null, { patterns: { twPhone: true } });

    // Then 7 筆手機號碼皆被匿名化，市話與 11 碼數字不受影響
    assert.equal(
      report.text,
      [
        "a: [手機號碼]",
        "b: [手機號碼]",
        "c: [手機號碼]",
        "d: [手機號碼]",
        "e: [手機號碼]",
        "f: [手機號碼]",
        "g: [手機號碼]",
        "市話: 02-2345-6789",
        "過長: 09123456789",
      ].join("\n"),
    );
    assert.equal(report.counts.twPhone, 7);
  });

  it("台灣身分證字號預設驗證官方檢查碼，並支援關閉檢查碼驗證與回退其他規則", () => {
    // Given 合法身分證、檢查碼不符字串、全形身分證，以及 A 接上合法中央大學學號的字串
    assert.equal(isValidTwNationalId("A123456789"), true);
    assert.equal(isValidTwNationalId("B120863158"), true);
    assert.equal(isValidTwNationalId("Ａ１２３４５６７８９"), true);
    assert.equal(isValidTwNationalId("A123456788"), false);

    const text = "合法 A123456789、全形 Ａ１２３４５６７８９、錯碼 A123456788、代號 A114302059";

    // When 同時開啟 twNationalId（預設驗檢查碼）與 ncuStudentId
    const strict = deidentifyTextWithReport(text, null, {
      patterns: { twNationalId: true, ncuStudentId: true },
    });

    // Then 合法與全形身分證被遮蔽，錯碼保留，A114302059 的中央大學學號仍會被正確遮蔽
    assert.equal(strict.text, "合法 [身分證字號]、全形 [身分證字號]、錯碼 A123456788、代號 A[學號]");
    assert.equal(strict.counts.twNationalId, 2);
    assert.equal(strict.counts.ncuStudentId, 1);

    // When 明確關閉檢查碼驗證（僅比對格式）
    const relaxed = deidentifyTextWithReport("錯碼 A123456788", null, {
      patterns: { twNationalId: true },
      validateTwNationalIdChecksum: false,
    });
    assert.equal(relaxed.text, "錯碼 [身分證字號]");
  });

  it("正確辨識中央大學 9 碼新制與 99 學年度以前舊制學號，並避免誤傷常見整數常數", () => {
    // Given 中央大學新制（100 學年度起）、舊制（99 學年度以前）與常見非學號數字
    assert.equal(isValidNcuStudentId("114302059"), true);
    assert.equal(isValidNcuStudentId("112502501"), true);
    assert.equal(isValidNcuStudentId("114-302-059"), true);
    assert.equal(isValidNcuStudentId("１１４３０２０５９"), true);
    assert.equal(isValidNcuStudentId("995002015"), true);
    assert.equal(isValidNcuStudentId("995002015", { includeLegacyNcuStudentId: false }), false);
    assert.equal(isValidNcuStudentId("100000000"), false);
    assert.equal(isValidNcuStudentId("100000007"), false);
    assert.equal(isValidNcuStudentId("114302000"), false);
    assert.equal(isValidNcuStudentId("123456789"), false);

    const text = [
      "工學院新生 114302059",
      "資電學院 112 502 501 與 112-502-502",
      "全形學號 １１４３０２０５９",
      "檔名 114302059_report.pdf",
      "舊制校友 995002015",
      "演算法常數 100000000 與 100000007 與 123456789",
      "過長數字 2026114302059",
    ].join("\n");

    // When 開啟 ncuStudentId
    const report = deidentifyTextWithReport(text, null, { patterns: { ncuStudentId: true } });

    // Then 6 筆中央大學學號全部替換，演算法常數與過長數字維持原樣
    assert.equal(
      report.text,
      [
        "工學院新生 [學號]",
        "資電學院 [學號] 與 [學號]",
        "全形學號 [學號]",
        "檔名 [學號]_report.pdf",
        "舊制校友 [學號]",
        "演算法常數 100000000 與 100000007 與 123456789",
        "過長數字 2026114302059",
      ].join("\n"),
    );
    assert.equal(report.counts.ncuStudentId, 6);
  });
});

describe("resolveAccountIdentity / resolveScopedIdentities / deidentifyTextForAccount", () => {
  const accounts = [
    { id: 10, username: "112502501", role: "student" },
    { id: 11, username: "112502502", role: "student" },
    { id: 12, username: "112502503", role: "student" },
    { id: 13, username: "112502504", role: "student" },
    { id: 14, username: "112502505", role: "student" },
    { id: 20, username: "prof_lin", role: "teacher" },
    { id: 30, username: "admin01", role: "admin" },
  ];
  const students = [
    { id: 1, name: "王小明", student_id: "112502501" },
    { id: 2, name: "陳小華", student_id: "112502502" },
    { id: 3, name: "林大強", student_id: "112502503" },
    { id: 4, name: "張退選", student_id: "112502504" },
    { id: 5, name: "外班同學", student_id: "112502505" },
  ];
  const teachers = [{ id: 1, name: "林老師", teacher_id: "prof_lin" }];
  const admins = [{ id: 1, name: "系統管理員", admin_id: "admin01" }];

  const mockAuthModel = createMockAuthModel({ accounts, students, teachers, admins });
  const mockGroupModel = createMockGroupModel({
    students,
    memberships: [
      { course_id: 100, group_id: 1, student_id: "112502501" },
      { course_id: 100, group_id: 1, student_id: "112502502" },
      { course_id: 100, group_id: 2, student_id: "112502503" },
    ],
  });
  const mockCourseModel = createMockCourseModel({
    courses: [
      { id: 100, course_code: "CS101" },
      { id: 200, course_code: "CS202" },
    ],
    students,
    teachers,
    teacherCourses: [{ course_id: 100, teacher_id: 1 }],
    enrollments: [
      { course_id: 100, student_id: 1, role: "student" },
      { course_id: 100, student_id: 2, role: "student" },
      { course_id: 100, student_id: 3, role: "student" },
      { course_id: 100, student_id: 4, role: "dropped" },
      { course_id: 200, student_id: 5, role: "student" },
    ],
  });

  const injectedModels = {
    authModel: mockAuthModel,
    groupModel: mockGroupModel,
    courseModel: mockCourseModel,
  };

  it("依 username 查詢學生姓名與學號並匿名化文字", async () => {
    // Given 資料庫中存在學生帳號 112502501（王小明）
    const text = "繳交人：王小明（學號 112502501），本題實作如下。";

    // When 呼叫 deidentifyTextForAccountWithReport
    const report = await deidentifyTextForAccountWithReport(text, "112502501", {
      authModel: mockAuthModel,
    });

    // Then 查出姓名與學號並完成去識別化
    assert.equal(report.text, "繳交人：[姓名]（學號 [學號]），本題實作如下。");
    assert.equal(report.masked, true);
    assert.deepEqual(report.counts, {
      name: 1,
      studentId: 1,
      email: 0,
      twPhone: 0,
      twNationalId: 0,
      ncuStudentId: 0,
    });
  });

  it("開啟 scope.groupMembers 時自動納入同組組員，不影響非同組同學", async () => {
    // Given 小組作業內容提到本人（王小明）、組員（陳小華）與他組同學（林大強）
    const text = "組長王小明（112502501）與組員陳小華（112502502）參考了林大強的簡報。";

    // When 開啟 groupMembers（不傳 groupId，依帳號與 courseCode 自動查同組組員）
    const result = await deidentifyTextForAccount(text, "112502501", {
      ...injectedModels,
      courseCode: "CS101",
      scope: { groupMembers: true },
    });

    // Then 本人與組員皆被匿名化，非同組的林大強仍維持原樣
    assert.equal(result, "組長[姓名]（[學號]）與組員[姓名]（[學號]）參考了林大強的簡報。");
  });

  it("支援明確指定 groupId 查詢該小組成員", async () => {
    // Given 指定 groupId = 1 查詢組員名單
    const identities = await resolveScopedIdentities("112502501", {
      ...injectedModels,
      groupId: 1,
      scope: { groupMembers: true },
    });

    // Then 名單包含王小明與陳小華，且已去重
    assert.deepEqual(
      identities.map((i) => ({ studentId: i.studentId, name: i.name })),
      [
        { studentId: "112502501", name: "王小明" },
        { studentId: "112502502", name: "陳小華" },
      ],
    );
  });

  it("開啟 scope.classmates 時納入同課程修課同學，並可控制是否含已退選學生與授課教師", async () => {
    // Given 文本提到本人、組員、同班同學、已退選同學、外班同學與授課教師
    const text = "王小明、陳小華、林大強、張退選、外班同學、林老師";

    // When 開啟 classmates（預設不含已退選與教師，未傳 courseCode 則自動查所屬課程）
    const activeOnly = await deidentifyTextForAccount(text, "112502501", {
      ...injectedModels,
      scope: { classmates: true },
    });
    assert.equal(activeOnly, "[姓名]、[姓名]、[姓名]、張退選、外班同學、林老師");

    // When 同時開啟 classmates、includeDropped 與 teachers
    const withAll = await deidentifyTextForAccount(text, "112502501", {
      ...injectedModels,
      courseCode: "CS101",
      scope: { classmates: true, includeDropped: true, teachers: true },
    });
    assert.equal(withAll, "[姓名]、[姓名]、[姓名]、[姓名]、外班同學、[姓名]");
  });

  it("可同時結合組員／同學範圍與敏感資料正則搜尋一次完成去識別化", async () => {
    // Given 小組報告含組員姓名學號、外部同學中央大學學號、信箱、手機與身分證
    const text =
      "組員：王小明、陳小華（112502502），聯絡陳小華 test@g.ncu.edu.tw / 0987-654-321，身分證 A123456789，受訪者學號 114302059。";

    // When 同時啟用 groupMembers 與 patterns: true
    const report = await deidentifyTextForAccountWithReport(text, "112502501", {
      ...injectedModels,
      courseId: 100,
      scope: { groupMembers: true },
      patterns: true,
    });

    // Then 所有個資皆被正確匿名化
    assert.equal(
      report.text,
      "組員：[姓名]、[姓名]（[學號]），聯絡[姓名] [信箱] / [手機號碼]，身分證 [身分證字號]，受訪者學號 [學號]。",
    );
    assert.deepEqual(report.counts, {
      name: 3,
      studentId: 1,
      email: 1,
      twPhone: 1,
      twNationalId: 1,
      ncuStudentId: 1,
    });
  });

  it("指定不存在的 courseCode 查詢範圍時明確拋出錯誤", async () => {
    // Given 不存在的課程代碼
    // When 開啟同學範圍查詢
    // Then 拋出明確錯誤而非靜默略過
    await assert.rejects(
      () =>
        deidentifyTextForAccount("王小明", "112502501", {
          ...injectedModels,
          courseCode: "NO_SUCH_COURSE",
          scope: { classmates: true },
        }),
      /找不到對應課程/,
    );
  });

  it("支援依 accounts.id（數字或物件）查詢教師與管理員帳號", async () => {
    // Given 以 accounts.id 查詢教師帳號
    const teacherIdentity = await resolveAccountIdentity(20, { authModel: mockAuthModel });
    assert.deepEqual(teacherIdentity, {
      accountId: 20,
      username: "prof_lin",
      studentId: "prof_lin",
      name: "林老師",
      role: "teacher",
    });

    // When 依物件 { accountId } 去識別化
    const result = await deidentifyTextForAccount(
      "由林老師 (prof_lin) 整理，管理員：系統管理員",
      [{ accountId: 20 }, { username: "admin01" }],
      { authModel: mockAuthModel },
    );

    // Then 教師與管理員資訊皆完成去識別化
    assert.equal(result, "由[姓名] ([學號]) 整理，管理員：[姓名]");
  });

  it("傳入物件已含姓名與學號時不需額外查詢資料庫", async () => {
    // Given 會報錯的 authModel（用來確認沒有被呼叫）
    const failAuthModel = {
      async findAccountByUsername() {
        throw new Error("不應查詢資料庫");
      },
    };

    // When 直接傳入完整身分物件
    const result = await deidentifyTextForAccount(
      "學生王小明（112502501）",
      { name: "王小明", studentId: "112502501" },
      { authModel: failAuthModel },
    );

    // Then 不查資料庫也能完成去識別化
    assert.equal(result, "學生[姓名]（[學號]）");
  });

  it("缺少帳號識別資訊時拋出明確錯誤", async () => {
    // Given 空的帳號識別參數
    // When 呼叫 deidentifyTextForAccount
    // Then 拋出錯誤，避免靜默放行未去識別化的資料
    await assert.rejects(() => deidentifyTextForAccount("王小明", ""), /缺少帳號識別資訊/);
    await assert.rejects(() => deidentifyTextForAccount("王小明", null), /缺少帳號識別資訊/);
    await assert.rejects(() => deidentifyTextForAccount("王小明", []), /缺少帳號識別資訊/);
  });

  it("查無對應帳號時預設拋出錯誤；明確開啟 allowMissingAccount 時仍遮蔽傳入識別字", async () => {
    // Given 資料庫中不存在的帳號 999999999
    const text = "學號 999999999 的筆記";

    // When 預設模式呼叫
    // Then 明確拋出錯誤，防止傳錯 ID 導致靜默外洩個資
    await assert.rejects(
      () => deidentifyTextForAccount(text, "999999999", { authModel: mockAuthModel }),
      /找不到對應帳號/,
    );

    // When 明確設定 allowMissingAccount: true
    const fallback = await deidentifyTextForAccount(text, "999999999", {
      authModel: mockAuthModel,
      allowMissingAccount: true,
    });

    // Then 至少將傳入的學號識別字匿名化
    assert.equal(fallback, "學號 [學號] 的筆記");
  });
});

describe("單次請求內一致性偽匿名化（pseudonymize / createPseudonymSession）", () => {
  it("同一個學生的姓名與學號對應同一代號，且多人之間互不混淆", () => {
    // Given 小組報告同時提及兩位組員的姓名與學號，以及重複出現的手機／信箱
    const identities = [
      { name: "王小明", studentId: "112502501", role: "student" },
      { name: "陳小華", studentId: "112502502", role: "student" },
    ];
    const text =
      "組長王小明（112502501）負責前端，陳小華（112502502）負責後端。" +
      "王小明再次確認 112502502 的程式；聯絡 0912-345-678 或 0912345678，" +
      "信箱 a@ncu.edu.tw、b@ncu.edu.tw、A@NCU.EDU.TW，另附他系學號 114302059 與 114-302-059。";

    // When 開啟 pseudonymize 與敏感資料正則
    const result = deidentifyText(text, identities, {
      pseudonymize: true,
      patterns: true,
    });

    // Then 王小明/112502501 對應 A、陳小華/112502502 對應 B、外部學號 114302059 對應 C，且同支手機與同信箱維持同一代號
    assert.equal(
      result,
      "組長[學生A]（[學號A]）負責前端，[學生B]（[學號B]）負責後端。" +
        "[學生A]再次確認 [學號B] 的程式；聯絡 [手機號碼A] 或 [手機號碼A]，" +
        "信箱 [信箱A]、[信箱B]、[信箱A]，另附他系學號 [學號C] 與 [學號C]。",
    );
  });

  it("透過 createPseudonymSession 跨多段文字保持一致代號，且超過 26 人自動進位 AA", () => {
    const session = createPseudonymSession();
    const identities = [
      { name: "王小明", studentId: "112502501", role: "student" },
      { name: "林大強", studentId: "112502503", role: "student" },
    ];

    const first = deidentifyText("112502503 先提出問題", identities, { pseudonymSession: session });
    const second = deidentifyText("王小明回覆林大強（112502503）", identities, { pseudonymSession: session });

    assert.equal(first, "[學號A] 先提出問題");
    assert.equal(second, "[學生B]回覆[學生A]（[學號A]）");

    // 驗證超過 26 位學生時自動進位至 AA
    const rolloverSession = createPseudonymSession();
    for (let i = 0; i < 26; i++) {
      const expected = String.fromCharCode(65 + i);
      assert.equal(rolloverSession.getPersonLabel(`id:s${i}`), expected);
    }
    assert.equal(rolloverSession.getPersonLabel("id:s26"), "AA");
  });
});
