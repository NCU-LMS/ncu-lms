import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLACEHOLDERS,
  deidentifyText,
  deidentifyTextWithReport,
  resolveAccountIdentity,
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

describe("deidentifyText / deidentifyTextWithReport", () => {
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
    assert.deepEqual(report.counts, { name: 2, studentId: 2 });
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

    // When 執行去識別化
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
    // Given 自訂佔位符與空值輸入
    assert.equal(DEFAULT_PLACEHOLDERS.name, "[姓名]");
    assert.equal(DEFAULT_PLACEHOLDERS.studentId, "[學號]");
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

describe("resolveAccountIdentity / deidentifyTextForAccount", () => {
  const mockAuthModel = createMockAuthModel({
    accounts: [
      { id: 10, username: "112502501", role: "student" },
      { id: 11, username: "112502502", role: "student" },
      { id: 20, username: "prof_lin", role: "teacher" },
      { id: 30, username: "admin01", role: "admin" },
    ],
    students: [
      { id: 1, name: "王小明", student_id: "112502501" },
      { id: 2, name: "陳小華", student_id: "112502502" },
    ],
    teachers: [{ id: 1, name: "林老師", teacher_id: "prof_lin" }],
    admins: [{ id: 1, name: "系統管理員", admin_id: "admin01" }],
  });

  it("依 username 查詢學生姓名與學號並匿名化文字", async () => {
    // Given 資料庫中存在學生帳號 112502501（王小明）
    const text = "繳交人：王小明（學號 112502501），本題實作如下。";

    // When 呼叫 deidentifyTextForAccount
    const report = await deidentifyTextForAccountWithReport(text, "112502501", {
      authModel: mockAuthModel,
    });

    // Then 查出姓名與學號並完成去識別化
    assert.equal(report.text, "繳交人：[姓名]（學號 [學號]），本題實作如下。");
    assert.equal(report.masked, true);
    assert.deepEqual(report.counts, { name: 1, studentId: 1 });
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
    const result = await deidentifyTextForAccount("由林老師 (prof_lin) 整理，管理員：系統管理員", [
      { accountId: 20 },
      { username: "admin01" },
    ], { authModel: mockAuthModel });

    // Then 教師與管理員資訊皆完成去識別化
    assert.equal(result, "由[姓名] ([學號]) 整理，管理員：[姓名]");
  });

  it("支援一次傳入多個帳號（例如小組作業成員）進行去識別化", async () => {
    // Given 小組作業含兩位組員的姓名與學號
    const text = "組員一：王小明 112502501；組員二：陳小華 112502502";

    // When 傳入帳號陣列
    const result = await deidentifyTextForAccount(text, ["112502501", "112502502"], {
      authModel: mockAuthModel,
    });

    // Then 所有組員的姓名與學號皆被匿名化
    assert.equal(result, "組員一：[姓名] [學號]；組員二：[姓名] [學號]");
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
    await assert.rejects(
      () => deidentifyTextForAccount("王小明", ""),
      /缺少帳號識別資訊/,
    );
    await assert.rejects(
      () => deidentifyTextForAccount("王小明", null),
      /缺少帳號識別資訊/,
    );
    await assert.rejects(
      () => deidentifyTextForAccount("王小明", []),
      /缺少帳號識別資訊/,
    );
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
