/**
 * 上傳給外部 AI 前的文字去識別化工具
 *
 * 提供兩種獨立呼叫介面：
 * 1. deidentifyText / deidentifyTextWithReport：純函式，直接傳入文字與帳號身分資料（姓名、學號）
 * 2. deidentifyTextForAccount / deidentifyTextForAccountWithReport：依帳號識別（username / accountId）
 *    透過 AuthModel 查詢對應姓名與學號後執行去識別化
 */

export const DEFAULT_PLACEHOLDERS = Object.freeze({
  name: "[姓名]",
  studentId: "[學號]",
});

const DEFAULT_MIN_NAME_LENGTH = 2;
const DEFAULT_MIN_STUDENT_ID_LENGTH = 2;
const HORIZONTAL_SPACE = "[ \\t\\u00A0\\u3000]";
const ASCII_ALNUM_BOUNDARY_BEFORE = "(?<![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])";
const ASCII_ALNUM_BOUNDARY_AFTER = "(?![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])";
const DIGIT_BOUNDARY_BEFORE = "(?<![0-9０-９])";
const DIGIT_BOUNDARY_AFTER = "(?![0-9０-９])";

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isAsciiDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function isAsciiLetter(ch) {
  return (ch >= "A" && ch <= "Z") || (ch >= "a" && ch <= "z");
}

function isAsciiAlnum(ch) {
  return isAsciiDigit(ch) || isAsciiLetter(ch);
}

function isCjkChar(ch) {
  return /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u{20000}-\u{2FA1F}]/u.test(ch);
}

/**
 * 將全形英數與全形空白轉為半形，供建立比對規則使用（不改動原文非命中區域）
 */
function toHalfwidthAlnumAndSpace(str) {
  let result = "";
  for (const ch of str) {
    const code = ch.codePointAt(0);
    if (
      (code >= 0xff10 && code <= 0xff19) || // ０-９
      (code >= 0xff21 && code <= 0xff3a) || // Ａ-Ｚ
      (code >= 0xff41 && code <= 0xff5a) // ａ-ｚ
    ) {
      result += String.fromCodePoint(code - 0xfee0);
    } else if (code === 0x3000) {
      result += " ";
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * 單一字元轉為同時涵蓋半形／全形與英文大小寫的正規表示式片段
 */
function toFullwidthAwareCharPattern(ch) {
  if (isAsciiDigit(ch)) {
    const fw = String.fromCharCode(ch.charCodeAt(0) + 0xfee0);
    return `[${ch}${fw}]`;
  }
  if (isAsciiLetter(ch)) {
    const lower = ch.toLowerCase();
    const upper = ch.toUpperCase();
    const fwLower = String.fromCharCode(lower.charCodeAt(0) + 0xfee0);
    const fwUpper = String.fromCharCode(upper.charCodeAt(0) + 0xfee0);
    return `[${lower}${upper}${fwLower}${fwUpper}]`;
  }
  return escapeRegExp(ch);
}

/**
 * 建立姓名比對規則：
 * - 中文姓名允許字元間出現水平空白（相容 PDF 擷取時字元被拆開的「王 小 明」格式）
 * - 英文／數字起訖時加上英數邊界，避免短英文姓名誤傷一般單字（例如 Li 誤傷 Linux）
 */
function buildNamePattern(rawName, minLength) {
  if (typeof rawName !== "string") return null;
  const normalized = toHalfwidthAlnumAndSpace(rawName)
    .replace(/[ \t\u00A0]+/g, " ")
    .trim();
  const compactLength = normalized.replace(/ /g, "").length;
  if (compactLength < minLength) return null;

  const chars = Array.from(normalized);
  let body = "";
  let prevChar = null;
  let firstChar = null;
  let lastChar = null;
  let hadSpace = false;

  for (const ch of chars) {
    if (ch === " ") {
      hadSpace = true;
      continue;
    }
    if (firstChar === null) firstChar = ch;
    if (prevChar !== null) {
      if (hadSpace) {
        body += isCjkChar(prevChar) || isCjkChar(ch) ? `${HORIZONTAL_SPACE}*` : `${HORIZONTAL_SPACE}+`;
      } else if (isCjkChar(prevChar) || isCjkChar(ch)) {
        body += `${HORIZONTAL_SPACE}*`;
      }
    }
    body += toFullwidthAwareCharPattern(ch);
    prevChar = ch;
    lastChar = ch;
    hadSpace = false;
  }

  if (!body) return null;
  const prefix = isAsciiAlnum(firstChar) ? ASCII_ALNUM_BOUNDARY_BEFORE : "";
  const suffix = isAsciiAlnum(lastChar) ? ASCII_ALNUM_BOUNDARY_AFTER : "";
  return { raw: normalized, pattern: `${prefix}${body}${suffix}` };
}

/**
 * 建立學號／帳號比對規則：
 * - 6 位以上純數字學號允許字元間有少量水平空白或連字號（相容 PDF 斷字與 112-502-501 格式），
 *   且僅限制前後不可接數字，確保 112502501_hw1.pdf、s112502501@ncu.edu.tw 等都能正確遮蔽
 * - 英數混雜或 email 型帳號以英數邊界比對（不分大小寫、相容全形字元）
 */
function buildStudentIdPattern(rawId, minLength) {
  if (rawId == null) return null;
  if (typeof rawId !== "string" && typeof rawId !== "number") return null;
  const normalized = toHalfwidthAlnumAndSpace(String(rawId)).trim();
  if (normalized.length < minLength) return null;

  const chars = Array.from(normalized);
  if (/^\d{6,}$/.test(normalized)) {
    const body = chars.map(toFullwidthAwareCharPattern).join("[ \\t\\u00A0\\u3000-]{0,2}");
    return {
      raw: normalized,
      pattern: `${DIGIT_BOUNDARY_BEFORE}${body}${DIGIT_BOUNDARY_AFTER}`,
    };
  }

  const body = chars.map(toFullwidthAwareCharPattern).join("");
  const prefix = isAsciiAlnum(chars[0]) ? ASCII_ALNUM_BOUNDARY_BEFORE : "";
  const suffix = isAsciiAlnum(chars[chars.length - 1]) ? ASCII_ALNUM_BOUNDARY_AFTER : "";
  return { raw: normalized, pattern: `${prefix}${body}${suffix}` };
}

function normalizeIdentityList(identityOrList) {
  if (!identityOrList) return [];
  const list = Array.isArray(identityOrList) ? identityOrList : [identityOrList];
  return list.filter((item) => item && typeof item === "object");
}

function buildRules(identities, options = {}) {
  const placeholders = {
    name: options.placeholders?.name ?? DEFAULT_PLACEHOLDERS.name,
    studentId: options.placeholders?.studentId ?? DEFAULT_PLACEHOLDERS.studentId,
  };
  const minNameLength = options.minNameLength ?? DEFAULT_MIN_NAME_LENGTH;
  const minStudentIdLength = options.minStudentIdLength ?? DEFAULT_MIN_STUDENT_ID_LENGTH;

  const rawRules = [];
  const seen = new Set();

  for (const identity of identities) {
    const idCandidates = [identity.studentId, identity.student_id, identity.username];
    for (const candidate of idCandidates) {
      const built = buildStudentIdPattern(candidate, minStudentIdLength);
      if (!built) continue;
      const key = `studentId:${built.pattern}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rawRules.push({
        type: "studentId",
        rawLength: built.raw.length,
        pattern: built.pattern,
        placeholder: placeholders.studentId,
      });
    }

    const builtName = buildNamePattern(identity.name, minNameLength);
    if (builtName) {
      const key = `name:${builtName.pattern}`;
      if (!seen.has(key)) {
        seen.add(key);
        rawRules.push({
          type: "name",
          rawLength: builtName.raw.length,
          pattern: builtName.pattern,
          placeholder: placeholders.name,
        });
      }
    }
  }

  // 長字串優先比對，避免較短規則截斷較長規則；同長度時學號優先於姓名
  rawRules.sort((a, b) => {
    if (b.rawLength !== a.rawLength) return b.rawLength - a.rawLength;
    if (a.type === b.type) return 0;
    return a.type === "studentId" ? -1 : 1;
  });

  return rawRules;
}

/**
 * 純函式：將文字中對應到的姓名與學號匿名化，並回傳不含原始個資的統計報告
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {object|object[]} identity 帳號身分（{ name, studentId, student_id, username }）或陣列
 * @param {object} [options]
 * @param {{ name?: string, studentId?: string }} [options.placeholders] 自訂替換佔位符
 * @param {number} [options.minNameLength=2] 姓名最小比對長度
 * @param {number} [options.minStudentIdLength=2] 學號最小比對長度
 * @returns {{ text: string, masked: boolean, counts: { name: number, studentId: number } }}
 */
export function deidentifyTextWithReport(text, identity, options = {}) {
  if (text == null || text === "") {
    return { text: "", masked: false, counts: { name: 0, studentId: 0 } };
  }
  if (typeof text !== "string") {
    throw new TypeError("待去識別化的內容必須為字串");
  }

  const identities = normalizeIdentityList(identity);
  const rules = buildRules(identities, options);
  if (rules.length === 0) {
    return { text, masked: false, counts: { name: 0, studentId: 0 } };
  }

  // 單次掃描替換，確保已插入的佔位符不會被後續規則重複替換
  const combined = new RegExp(rules.map((r) => `(${r.pattern})`).join("|"), "g");
  const counts = { name: 0, studentId: 0 };

  const anonymized = text.replace(combined, (...args) => {
    for (let i = 0; i < rules.length; i++) {
      if (args[i + 1] !== undefined) {
        counts[rules[i].type] += 1;
        return rules[i].placeholder;
      }
    }
    return args[0];
  });

  return {
    text: anonymized,
    masked: counts.name + counts.studentId > 0,
    counts,
  };
}

/**
 * 純函式：將文字中對應到的姓名與學號匿名化，直接回傳去識別化後的字串
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {object|object[]} identity 帳號身分（{ name, studentId, student_id, username }）或陣列
 * @param {object} [options]
 * @returns {string}
 */
export function deidentifyText(text, identity, options = {}) {
  return deidentifyTextWithReport(text, identity, options).text;
}

function parsePositiveInt(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const num = Number(value.trim());
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function extractIdentifierInfo(accountIdentifier) {
  if (typeof accountIdentifier === "string") {
    const username = accountIdentifier.trim();
    return username ? { username } : null;
  }
  if (typeof accountIdentifier === "number" && Number.isInteger(accountIdentifier) && accountIdentifier > 0) {
    return { accountId: accountIdentifier };
  }
  if (accountIdentifier && typeof accountIdentifier === "object") {
    const rawUsername =
      accountIdentifier.username ?? accountIdentifier.studentId ?? accountIdentifier.student_id ?? null;
    const username =
      typeof rawUsername === "string" || typeof rawUsername === "number"
        ? String(rawUsername).trim()
        : "";
    const rawAccountId = accountIdentifier.accountId ?? accountIdentifier.id ?? null;
    const accountId = parsePositiveInt(rawAccountId);
    const name = typeof accountIdentifier.name === "string" ? accountIdentifier.name.trim() : "";

    if (!username && !accountId && !name) return null;
    return {
      username: username || null,
      accountId,
      name: name || null,
      studentId:
        typeof accountIdentifier.studentId === "string" || typeof accountIdentifier.studentId === "number"
          ? accountIdentifier.studentId
          : typeof accountIdentifier.student_id === "string" || typeof accountIdentifier.student_id === "number"
            ? accountIdentifier.student_id
            : null,
    };
  }
  return null;
}

async function getDefaultAuthModel() {
  // 延遲載入 AuthModel，避免純函式呼叫或單元測試在未連資料庫時就觸發連線池建立
  const mod = await import("../models/authModel.js");
  return mod.AuthModel;
}

async function fetchProfileByRole(authModel, role, username) {
  if (role === "teacher") {
    return (await authModel.getTeacherById(username)) || null;
  }
  if (role === "admin") {
    return (await authModel.getAdminById(username)) || null;
  }
  return (await authModel.getStudentById(username)) || null;
}

/**
 * 依帳號識別資訊查詢對應的帳號姓名與學號
 *
 * @param {string|number|object} accountIdentifier username 字串、accounts.id 數字，或含帳號欄位的物件
 * @param {object} [options]
 * @param {object} [options.authModel] 供測試注入的 AuthModel 替代實作
 * @param {function} [options.resolveIdentity] 供測試注入的自訂查詢函式
 * @param {boolean} [options.forceLookup=false] 即使傳入物件已含姓名與學號，仍強制查資料庫
 * @returns {Promise<{ accountId: number|null, username: string|null, studentId: string|null, name: string|null, role: string|null }|null>}
 */
export async function resolveAccountIdentity(accountIdentifier, options = {}) {
  const parsed = extractIdentifierInfo(accountIdentifier);
  if (!parsed) {
    throw new Error("缺少帳號識別資訊，無法執行去識別化");
  }

  if (typeof options.resolveIdentity === "function") {
    return options.resolveIdentity(accountIdentifier);
  }

  const existingId = parsed.studentId != null ? String(parsed.studentId).trim() : parsed.username;
  if (!options.forceLookup && parsed.name && existingId) {
    return {
      accountId: parsed.accountId ?? null,
      username: parsed.username || existingId,
      studentId: existingId,
      name: parsed.name,
      role: null,
    };
  }

  const authModel = options.authModel || (await getDefaultAuthModel());
  let account = null;

  if (parsed.username) {
    account = (await authModel.findAccountByUsername(parsed.username)) || null;
  } else if (parsed.accountId != null) {
    account = (await authModel.findAccountById(parsed.accountId)) || null;
  }

  if (!account) {
    // 若 accounts 查無資料，仍檢查 students 表（相容僅有學生資料列的情境）
    if (parsed.username) {
      const student = (await authModel.getStudentById(parsed.username)) || null;
      if (student) {
        return {
          accountId: null,
          username: student.student_id,
          studentId: student.student_id,
          name: student.name || parsed.name || null,
          role: "student",
        };
      }
    }
    return null;
  }

  const profile = await fetchProfileByRole(authModel, account.role, account.username);
  return {
    accountId: account.id ?? null,
    username: account.username,
    studentId: profile?.student_id || account.username,
    name: profile?.name || parsed.name || null,
    role: account.role || null,
  };
}

/**
 * 依單一或多個帳號識別資訊查詢對應姓名與學號，對文字進行去識別化並回傳統計報告
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {string|number|object|Array<string|number|object>} accountIdentifier 帳號識別資訊或陣列
 * @param {object} [options]
 * @param {boolean} [options.allowMissingAccount=false] 找不到帳號時是否允許僅依傳入識別字進行遮蔽而非拋錯
 * @returns {Promise<{ text: string, masked: boolean, counts: { name: number, studentId: number } }>}
 */
export async function deidentifyTextForAccountWithReport(text, accountIdentifier, options = {}) {
  const identifiers = Array.isArray(accountIdentifier) ? accountIdentifier : [accountIdentifier];
  if (identifiers.length === 0) {
    throw new Error("缺少帳號識別資訊，無法執行去識別化");
  }

  // 先驗證所有識別參數格式，避免空白文字掩蓋呼叫端傳參錯誤
  const parsedList = identifiers.map((item) => {
    const parsed = extractIdentifierInfo(item);
    if (!parsed) {
      throw new Error("缺少帳號識別資訊，無法執行去識別化");
    }
    return { raw: item, parsed };
  });

  if (text == null || text === "") {
    return { text: "", masked: false, counts: { name: 0, studentId: 0 } };
  }
  if (typeof text !== "string") {
    throw new TypeError("待去識別化的內容必須為字串");
  }

  const resolvedIdentities = [];
  for (const { raw, parsed } of parsedList) {
    const identity = await resolveAccountIdentity(raw, options);
    if (!identity) {
      if (!options.allowMissingAccount) {
        throw new Error("找不到對應帳號，無法執行去識別化");
      }
      resolvedIdentities.push({
        username: parsed.username,
        studentId: parsed.studentId ?? parsed.username,
        name: parsed.name,
      });
      continue;
    }
    resolvedIdentities.push(identity);
  }

  return deidentifyTextWithReport(text, resolvedIdentities, options);
}

/**
 * 依單一或多個帳號識別資訊查詢對應姓名與學號，回傳去識別化後的文字內容
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {string|number|object|Array<string|number|object>} accountIdentifier 帳號識別資訊或陣列
 * @param {object} [options]
 * @returns {Promise<string>}
 */
export async function deidentifyTextForAccount(text, accountIdentifier, options = {}) {
  const report = await deidentifyTextForAccountWithReport(text, accountIdentifier, options);
  return report.text;
}
