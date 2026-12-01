/**
 * 上傳給外部 AI 前的文字去識別化工具
 *
 * 提供兩種獨立呼叫介面：
 * 1. deidentifyText / deidentifyTextWithReport：純函式，直接傳入文字與帳號身分資料（姓名、學號），
 *    並可選擇開啟敏感資料正則搜尋（Email、台灣手機號碼、台灣身分證字號、中央大學學號）
 * 2. deidentifyTextForAccount / deidentifyTextForAccountWithReport：依帳號識別（username / accountId）
 *    查詢對應姓名與學號後執行去識別化，可選擴充搜尋範圍至同組組員、同課程同學與授課教師
 */

export const DEFAULT_PLACEHOLDERS = Object.freeze({
  name: "[姓名]",
  studentId: "[學號]",
  email: "[信箱]",
  twPhone: "[手機號碼]",
  twNationalId: "[身分證字號]",
  ncuStudentId: "[學號]",
});

export const DEFAULT_PSEUDONYM_PREFIXES = Object.freeze({
  name: "學生",
  teacherName: "教師",
  studentId: "學號",
  email: "信箱",
  twPhone: "手機號碼",
  twNationalId: "身分證字號",
  ncuStudentId: "學號",
});

export const DEFAULT_PATTERN_OPTIONS = Object.freeze({
  email: false,
  twPhone: false,
  twNationalId: false,
  ncuStudentId: false,
});

export const DEFAULT_SCOPE_OPTIONS = Object.freeze({
  groupMembers: false,
  classmates: false,
  teachers: false,
  includeDropped: false,
});

const DEFAULT_MIN_NAME_LENGTH = 2;
const DEFAULT_MIN_STUDENT_ID_LENGTH = 2;
const DEFAULT_NCU_MIN_YEAR = 100;
const DEFAULT_NCU_MAX_YEAR = 120;
const DEFAULT_NCU_LEGACY_MIN_YEAR = 85;
const DEFAULT_NCU_LEGACY_MAX_YEAR = 99;

const HORIZONTAL_SPACE = "[ \\t\\u00A0\\u3000]";
const DIGIT_CHAR = "[0-9０-９]";
const PHONE_SEP = "[- \\t\\u00A0\\u3000－]?";
const NCU_SEP = "[- \\t\\u00A0\\u3000－]?";

const ASCII_ALNUM_BOUNDARY_BEFORE = "(?<![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])";
const ASCII_ALNUM_BOUNDARY_AFTER = "(?![A-Za-z0-9Ａ-Ｚａ-ｚ０-９])";
const DIGIT_BOUNDARY_BEFORE = "(?<![0-9０-９])";
const DIGIT_BOUNDARY_AFTER = "(?![0-9０-９])";

const EMAIL_PATTERN =
  "(?<![A-Za-z0-9._%+-])[A-Za-z0-9][A-Za-z0-9._%+-]{0,63}[@＠](?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])";

const TW_PHONE_LOCAL_PATTERN =
  `[0０][9９]${DIGIT_CHAR}{2}${PHONE_SEP}${DIGIT_CHAR}{3}${PHONE_SEP}${DIGIT_CHAR}{3}`;
const TW_PHONE_INTL_PATTERN =
  `(?:\\([+＋]?[8８][8８][6６]\\)|[+＋][8８][8８][6６]|[8８][8８][6６][- \\t\\u00A0\\u3000－])${PHONE_SEP}(?:[0０]${PHONE_SEP})?[9９]${DIGIT_CHAR}{2}${PHONE_SEP}${DIGIT_CHAR}{3}${PHONE_SEP}${DIGIT_CHAR}{3}`;
const TW_PHONE_PATTERN =
  `${DIGIT_BOUNDARY_BEFORE}(?:${TW_PHONE_INTL_PATTERN}|${TW_PHONE_LOCAL_PATTERN})${DIGIT_BOUNDARY_AFTER}`;

const TW_NATIONAL_ID_PATTERN =
  `${ASCII_ALNUM_BOUNDARY_BEFORE}[A-Za-zＡ-Ｚａ-ｚ][1289１２８９]${DIGIT_CHAR}{8}${ASCII_ALNUM_BOUNDARY_AFTER}`;

const NCU_MODERN_PATTERN =
  `[1１]${DIGIT_CHAR}{2}${NCU_SEP}[1-9１-９]${DIGIT_CHAR}{2}${NCU_SEP}${DIGIT_CHAR}{3}`;
const NCU_LEGACY_PATTERN =
  `(?:[8８][5-9５-９]|[9９]${DIGIT_CHAR})${NCU_SEP}[1-9１-９]${DIGIT_CHAR}{3}${NCU_SEP}${DIGIT_CHAR}{3}`;
const NCU_STUDENT_ID_PATTERN =
  `${DIGIT_BOUNDARY_BEFORE}(?:${NCU_MODERN_PATTERN}|${NCU_LEGACY_PATTERN})${DIGIT_BOUNDARY_AFTER}`;

const TW_ID_LETTER_CODE = Object.freeze({
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17,
  I: 34, J: 18, K: 19, L: 20, M: 21, N: 22, O: 35, P: 23,
  Q: 24, R: 25, S: 26, T: 27, U: 28, V: 29, W: 32, X: 30,
  Y: 31, Z: 33,
});
const TW_ID_DIGIT_WEIGHTS = Object.freeze([8, 7, 6, 5, 4, 3, 2, 1, 1]);

function createEmptyCounts() {
  return {
    name: 0,
    studentId: 0,
    email: 0,
    twPhone: 0,
    twNationalId: 0,
    ncuStudentId: 0,
  };
}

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
 * 將全形英數與全形空白轉為半形，供建立比對規則與格式檢核使用（不改動原文非命中區域）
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
 * 檢核台灣國民身分證字號（及新式外來人口統一證號）格式與官方檢查碼
 */
export function isValidTwNationalId(value) {
  if (typeof value !== "string") return false;
  const normalized = toHalfwidthAlnumAndSpace(value).trim().toUpperCase();
  if (!/^[A-Z][1289]\d{8}$/.test(normalized)) return false;

  const letterCode = TW_ID_LETTER_CODE[normalized[0]];
  if (!letterCode) return false;

  let sum = Math.floor(letterCode / 10) * 1 + (letterCode % 10) * 9;
  for (let i = 0; i < TW_ID_DIGIT_WEIGHTS.length; i++) {
    sum += Number(normalized[i + 1]) * TW_ID_DIGIT_WEIGHTS[i];
  }
  return sum % 10 === 0;
}

/**
 * 檢核國立中央大學 9 碼學號結構：
 * - 100 學年度起（新制）：入學民國年（3 碼，預設 100-120）＋ 學院（1-9）＋ 學制（0-9）＋ 系所（0-9）＋ 流水號（非 000）
 * - 99 學年度以前（舊制，可由 includeLegacyNcuStudentId 控制）：入學民國年（2 碼，85-99）＋ 系所代碼（4 碼，首碼 1-9）＋ 流水號（非 000）
 */
export function isValidNcuStudentId(value, options = {}) {
  if (typeof value !== "string" && typeof value !== "number") return false;
  const digits = toHalfwidthAlnumAndSpace(String(value)).replace(/[- \t\u00A0\u3000－]/g, "");
  if (!/^\d{9}$/.test(digits)) return false;

  const serial = digits.slice(6, 9);
  if (serial === "000") return false;

  const minModernYear = options.ncuMinYear ?? DEFAULT_NCU_MIN_YEAR;
  const maxModernYear = options.ncuMaxYear ?? DEFAULT_NCU_MAX_YEAR;
  const modernYear = Number(digits.slice(0, 3));
  const collegeCode = Number(digits[3]);
  if (modernYear >= minModernYear && modernYear <= maxModernYear && collegeCode >= 1 && collegeCode <= 9) {
    return true;
  }

  if (options.includeLegacyNcuStudentId !== false) {
    const legacyYear = Number(digits.slice(0, 2));
    const legacyDeptHead = Number(digits[2]);
    if (
      legacyYear >= DEFAULT_NCU_LEGACY_MIN_YEAR &&
      legacyYear <= DEFAULT_NCU_LEGACY_MAX_YEAR &&
      legacyDeptHead >= 1 &&
      legacyDeptHead <= 9
    ) {
      return true;
    }
  }

  return false;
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

function normalizePatternOptions(patterns) {
  if (patterns === true) {
    return {
      email: true,
      twPhone: true,
      twNationalId: true,
      ncuStudentId: true,
    };
  }
  if (!patterns || typeof patterns !== "object") {
    return { ...DEFAULT_PATTERN_OPTIONS };
  }
  return {
    email: Boolean(patterns.email),
    twPhone: Boolean(patterns.twPhone),
    twNationalId: Boolean(patterns.twNationalId),
    ncuStudentId: Boolean(patterns.ncuStudentId),
  };
}

function normalizeScopeOptions(scope) {
  if (!scope || typeof scope !== "object") {
    return { ...DEFAULT_SCOPE_OPTIONS };
  }
  return {
    groupMembers: Boolean(scope.groupMembers),
    classmates: Boolean(scope.classmates),
    teachers: Boolean(scope.teachers),
    includeDropped: Boolean(scope.includeDropped),
  };
}

function resolvePlaceholders(customPlaceholders = {}) {
  return {
    name: customPlaceholders?.name ?? DEFAULT_PLACEHOLDERS.name,
    studentId: customPlaceholders?.studentId ?? DEFAULT_PLACEHOLDERS.studentId,
    email: customPlaceholders?.email ?? DEFAULT_PLACEHOLDERS.email,
    twPhone: customPlaceholders?.twPhone ?? DEFAULT_PLACEHOLDERS.twPhone,
    twNationalId: customPlaceholders?.twNationalId ?? DEFAULT_PLACEHOLDERS.twNationalId,
    ncuStudentId: customPlaceholders?.ncuStudentId ?? DEFAULT_PLACEHOLDERS.ncuStudentId,
  };
}

function resolvePseudonymPrefixes(customPrefixes = {}) {
  return {
    name: customPrefixes?.name ?? DEFAULT_PSEUDONYM_PREFIXES.name,
    teacherName: customPrefixes?.teacherName ?? DEFAULT_PSEUDONYM_PREFIXES.teacherName,
    studentId: customPrefixes?.studentId ?? DEFAULT_PSEUDONYM_PREFIXES.studentId,
    email: customPrefixes?.email ?? DEFAULT_PSEUDONYM_PREFIXES.email,
    twPhone: customPrefixes?.twPhone ?? DEFAULT_PSEUDONYM_PREFIXES.twPhone,
    twNationalId: customPrefixes?.twNationalId ?? DEFAULT_PSEUDONYM_PREFIXES.twNationalId,
    ncuStudentId: customPrefixes?.ncuStudentId ?? DEFAULT_PSEUDONYM_PREFIXES.ncuStudentId,
  };
}

function indexToAlphaLabel(index) {
  let n = index;
  let label = "";
  while (n >= 0) {
    label = String.fromCharCode(65 + (n % 26)) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

/**
 * 建立單次 AI 請求內共用的一致性偽匿名化工作階段（僅存在記憶體中，請求結束即釋放）
 * 同一個學生在同次請求中不論以姓名或學號出現，皆對應相同代號（如 [學生A] / [學號A]）
 */
export function createPseudonymSession() {
  const maps = {
    person: new Map(),
    email: new Map(),
    twPhone: new Map(),
    twNationalId: new Map(),
  };
  const counters = {
    person: 0,
    email: 0,
    twPhone: 0,
    twNationalId: 0,
  };

  function getOrAssign(bucket, key) {
    const map = maps[bucket];
    if (map.has(key)) return map.get(key);
    const label = indexToAlphaLabel(counters[bucket]);
    counters[bucket] += 1;
    map.set(key, label);
    return label;
  }

  return {
    getPersonLabel(personKey) {
      return getOrAssign("person", personKey);
    },
    getPatternLabel(bucket, normalizedValue) {
      return getOrAssign(bucket, normalizedValue);
    },
  };
}

function buildPersonKey(identity) {
  const rawId = identity?.studentId ?? identity?.student_id ?? identity?.username ?? null;
  if (rawId != null && String(rawId).trim() !== "") {
    return `id:${toHalfwidthAlnumAndSpace(String(rawId)).trim().toLowerCase()}`;
  }
  if (typeof identity?.name === "string" && identity.name.trim() !== "") {
    const normName = toHalfwidthAlnumAndSpace(identity.name).replace(/[ \t\u00A0]+/g, " ").trim().toLowerCase();
    return `name:${normName}`;
  }
  return null;
}

function normalizeEmailForSession(matched) {
  return toHalfwidthAlnumAndSpace(matched).trim().toLowerCase().replace(/＠/g, "@");
}

function normalizeTwPhoneForSession(matched) {
  const digits = toHalfwidthAlnumAndSpace(matched).replace(/[^0-9]/g, "");
  return digits.replace(/^8860?9/, "09");
}

function normalizeTwNationalIdForSession(matched) {
  return toHalfwidthAlnumAndSpace(matched).trim().toUpperCase();
}

function normalizeNcuStudentIdForSession(matched) {
  return toHalfwidthAlnumAndSpace(matched).replace(/[- \t\u00A0\u3000－]/g, "");
}

function resolveReplacement(rule, matched, pseudonymCtx) {
  if (!pseudonymCtx) return rule.placeholder;
  const { session, prefixes } = pseudonymCtx;

  if (rule.type === "name") {
    const key = rule.personKey || `name:${toHalfwidthAlnumAndSpace(matched).replace(/[ \t\u00A0]+/g, "").toLowerCase()}`;
    const label = session.getPersonLabel(key);
    const prefix = rule.identityRole === "teacher" ? prefixes.teacherName : prefixes.name;
    return `[${prefix}${label}]`;
  }
  if (rule.type === "studentId") {
    const key = rule.personKey || `id:${toHalfwidthAlnumAndSpace(matched).trim().toLowerCase()}`;
    const label = session.getPersonLabel(key);
    return `[${prefixes.studentId}${label}]`;
  }
  if (rule.type === "ncuStudentId") {
    const digits = normalizeNcuStudentIdForSession(matched);
    const label = session.getPersonLabel(`id:${digits}`);
    return `[${prefixes.ncuStudentId}${label}]`;
  }
  if (rule.type === "email") {
    const label = session.getPatternLabel("email", normalizeEmailForSession(matched));
    return `[${prefixes.email}${label}]`;
  }
  if (rule.type === "twPhone") {
    const label = session.getPatternLabel("twPhone", normalizeTwPhoneForSession(matched));
    return `[${prefixes.twPhone}${label}]`;
  }
  if (rule.type === "twNationalId") {
    const label = session.getPatternLabel("twNationalId", normalizeTwNationalIdForSession(matched));
    return `[${prefixes.twNationalId}${label}]`;
  }
  return rule.placeholder;
}

function buildRules(identities, options = {}) {
  const placeholders = resolvePlaceholders(options.placeholders);
  const patternFlags = normalizePatternOptions(options.patterns);
  const minNameLength = options.minNameLength ?? DEFAULT_MIN_NAME_LENGTH;
  const minStudentIdLength = options.minStudentIdLength ?? DEFAULT_MIN_STUDENT_ID_LENGTH;

  const accountRules = [];
  const seen = new Set();

  for (const identity of identities) {
    const personKey = buildPersonKey(identity);
    const identityRole = identity?.role || null;
    const idCandidates = [identity.studentId, identity.student_id, identity.username];
    for (const candidate of idCandidates) {
      const built = buildStudentIdPattern(candidate, minStudentIdLength);
      if (!built) continue;
      const key = `studentId:${built.pattern}`;
      if (seen.has(key)) continue;
      seen.add(key);
      accountRules.push({
        type: "studentId",
        rawLength: built.raw.length,
        pattern: built.pattern,
        placeholder: placeholders.studentId,
        personKey,
        identityRole,
      });
    }

    const builtName = buildNamePattern(identity.name, minNameLength);
    if (builtName) {
      const key = `name:${builtName.pattern}`;
      if (!seen.has(key)) {
        seen.add(key);
        accountRules.push({
          type: "name",
          rawLength: builtName.raw.length,
          pattern: builtName.pattern,
          placeholder: placeholders.name,
          personKey,
          identityRole,
        });
      }
    }
  }

  // 帳號名單規則依長字串優先比對，避免較短規則截斷較長規則；同長度時學號優先於姓名
  accountRules.sort((a, b) => {
    if (b.rawLength !== a.rawLength) return b.rawLength - a.rawLength;
    if (a.type === b.type) return 0;
    return a.type === "studentId" ? -1 : 1;
  });

  const finalRules = [];

  // 開啟 Email 偵測時排在最前，避免 112502501@cc.ncu.edu.tw 被學號規則先切開而殘留網域
  if (patternFlags.email) {
    finalRules.push({
      type: "email",
      pattern: EMAIL_PATTERN,
      placeholder: placeholders.email,
    });
  }

  finalRules.push(...accountRules);

  if (patternFlags.twPhone) {
    finalRules.push({
      type: "twPhone",
      pattern: TW_PHONE_PATTERN,
      placeholder: placeholders.twPhone,
    });
  }

  if (patternFlags.twNationalId) {
    const checkChecksum = options.validateTwNationalIdChecksum !== false;
    finalRules.push({
      type: "twNationalId",
      pattern: TW_NATIONAL_ID_PATTERN,
      placeholder: placeholders.twNationalId,
      validate: checkChecksum ? (matched) => isValidTwNationalId(matched) : null,
    });
  }

  if (patternFlags.ncuStudentId) {
    finalRules.push({
      type: "ncuStudentId",
      pattern: NCU_STUDENT_ID_PATTERN,
      placeholder: placeholders.ncuStudentId,
      validate: (matched) => isValidNcuStudentId(matched, options),
    });
  }

  return finalRules;
}

function applyRules(text, rules, counts, pseudonymCtx = null) {
  if (!text || rules.length === 0) return text;
  const combined = new RegExp(rules.map((r) => `(${r.pattern})`).join("|"), "g");

  return text.replace(combined, (...args) => {
    const matched = args[0];
    for (let i = 0; i < rules.length; i++) {
      if (args[i + 1] !== undefined) {
        const rule = rules[i];
        if (rule.validate && !rule.validate(matched)) {
          // 驗證未通過（例如疑似身分證字號檢查碼不符）時，改用其餘規則重跑該片段，
          // 避免意外吞掉內含的中央大學學號或帳號資訊
          const fallbackRules = rules.filter((candidate) => candidate !== rule);
          return applyRules(matched, fallbackRules, counts, pseudonymCtx);
        }
        counts[rule.type] += 1;
        return resolveReplacement(rule, matched, pseudonymCtx);
      }
    }
    return matched;
  });
}

/**
 * 純函式：將文字中對應到的姓名、學號及可選敏感資料匿名化，並回傳不含原始個資的統計報告
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {object|object[]|null} identity 帳號身分（{ name, studentId, student_id, username }）或陣列；僅使用正則規則時可傳 null
 * @param {object} [options]
 * @param {{ name?: string, studentId?: string, email?: string, twPhone?: string, twNationalId?: string, ncuStudentId?: string }} [options.placeholders] 自訂替換佔位符（pseudonymize 為 false 時生效）
 * @param {boolean} [options.pseudonymize=false] 是否啟用一致性代號（如 [學生A] / [學號A]）
 * @param {object} [options.pseudonymSession] 跨多段文字共用之偽匿名化工作階段（由 createPseudonymSession 建立）
 * @param {{ name?: string, teacherName?: string, studentId?: string, email?: string, twPhone?: string, twNationalId?: string, ncuStudentId?: string }} [options.pseudonymPrefixes] 自訂一致性代號前綴
 * @param {boolean|{ email?: boolean, twPhone?: boolean, twNationalId?: boolean, ncuStudentId?: boolean }} [options.patterns] 可開關的敏感資料正則搜尋
 * @param {boolean} [options.validateTwNationalIdChecksum=true] 身分證字號是否驗證官方檢查碼
 * @param {boolean} [options.includeLegacyNcuStudentId=true] 中央大學學號是否包含 99 學年度以前舊制
 * @param {number} [options.ncuMinYear=100] 中央大學新制學號最小入學民國年
 * @param {number} [options.ncuMaxYear=120] 中央大學新制學號最大入學民國年
 * @param {number} [options.minNameLength=2] 姓名最小比對長度
 * @param {number} [options.minStudentIdLength=2] 學號最小比對長度
 * @returns {{ text: string, masked: boolean, counts: { name: number, studentId: number, email: number, twPhone: number, twNationalId: number, ncuStudentId: number } }}
 */
export function deidentifyTextWithReport(text, identity, options = {}) {
  if (text == null || text === "") {
    return { text: "", masked: false, counts: createEmptyCounts() };
  }
  if (typeof text !== "string") {
    throw new TypeError("待去識別化的內容必須為字串");
  }

  const identities = normalizeIdentityList(identity);
  const rules = buildRules(identities, options);
  const counts = createEmptyCounts();
  if (rules.length === 0) {
    return { text, masked: false, counts };
  }

  const usePseudonym = Boolean(options.pseudonymize || options.pseudonymSession);
  const pseudonymCtx = usePseudonym
    ? {
      session: options.pseudonymSession || createPseudonymSession(),
      prefixes: resolvePseudonymPrefixes(options.pseudonymPrefixes),
    }
    : null;

  const anonymized = applyRules(text, rules, counts, pseudonymCtx);
  const totalReplaced = Object.values(counts).reduce((sum, n) => sum + n, 0);

  return {
    text: anonymized,
    masked: totalReplaced > 0,
    counts,
  };
}

/**
 * 純函式：將文字中對應到的姓名、學號及可選敏感資料匿名化，直接回傳去識別化後的字串
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {object|object[]|null} identity 帳號身分（{ name, studentId, student_id, username }）或陣列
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
  // 延遲載入 Model，避免純函式呼叫或單元測試在未連資料庫時觸發連線池建立
  const mod = await import("../models/authModel.js");
  return mod.AuthModel;
}

async function getDefaultGroupModel() {
  const mod = await import("../models/groupModel.js");
  return mod.GroupModel;
}

async function getDefaultCourseModel() {
  const mod = await import("../models/courseModel.js");
  return mod.CourseModel;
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

function deduplicateIdentities(identities) {
  const deduped = [];
  const seen = new Set();
  for (const item of identities) {
    if (!item || typeof item !== "object") continue;
    const idKey = String(item.studentId ?? item.student_id ?? item.username ?? "").trim().toLowerCase();
    const nameKey = String(item.name ?? "").trim();
    if (!idKey && !nameKey) continue;
    const key = `${idKey}\u0000${nameKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }
  return deduped;
}

async function resolveCourseIdOption(options = {}) {
  const explicitId = parsePositiveInt(options.courseId);
  if (explicitId != null) return explicitId;

  const rawCode = typeof options.courseCode === "string" ? options.courseCode.trim() : "";
  if (!rawCode) return null;

  const courseModel = options.courseModel || (await getDefaultCourseModel());
  const course = await courseModel.findCourseByCode(rawCode);
  if (!course?.id) {
    throw new Error("找不到對應課程，無法查詢去識別化名單");
  }
  return Number(course.id);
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
 * 依帳號與搜尋範圍設定（本人、同組組員、同課程同學、授課教師）查詢完整待匿名化身分清單
 *
 * @param {string|number|object|Array<string|number|object>} accountIdentifier 帳號識別資訊或陣列
 * @param {object} [options]
 * @param {{ groupMembers?: boolean, classmates?: boolean, teachers?: boolean, includeDropped?: boolean }} [options.scope] 搜尋範圍開關
 * @param {number} [options.courseId] 指定課程 ID（courses.id）
 * @param {string} [options.courseCode] 指定課程代碼（courses.course_code）
 * @param {number} [options.groupId] 指定小組 ID（course_groups.id）
 * @param {boolean} [options.allowMissingAccount=false] 找不到帳號時是否允許回退僅遮蔽傳入識別字
 * @param {object} [options.authModel] 供測試注入的 AuthModel
 * @param {object} [options.groupModel] 供測試注入的 GroupModel
 * @param {object} [options.courseModel] 供測試注入的 CourseModel
 * @returns {Promise<Array<{ username: string|null, studentId: string|null, name: string|null, role?: string|null }>>}
 */
export async function resolveScopedIdentities(accountIdentifier, options = {}) {
  const identifiers = Array.isArray(accountIdentifier) ? accountIdentifier : [accountIdentifier];
  if (identifiers.length === 0) {
    throw new Error("缺少帳號識別資訊，無法執行去識別化");
  }

  const parsedList = identifiers.map((item) => {
    const parsed = extractIdentifierInfo(item);
    if (!parsed) {
      throw new Error("缺少帳號識別資訊，無法執行去識別化");
    }
    return { raw: item, parsed };
  });

  const baseIdentities = [];
  for (const { raw, parsed } of parsedList) {
    const identity = await resolveAccountIdentity(raw, options);
    if (!identity) {
      if (!options.allowMissingAccount) {
        throw new Error("找不到對應帳號，無法執行去識別化");
      }
      baseIdentities.push({
        username: parsed.username,
        studentId: parsed.studentId ?? parsed.username,
        name: parsed.name,
      });
      continue;
    }
    baseIdentities.push(identity);
  }

  const scope = normalizeScopeOptions(options.scope);
  if (!scope.groupMembers && !scope.classmates && !scope.teachers) {
    return deduplicateIdentities(baseIdentities);
  }

  const resolvedCourseId = await resolveCourseIdOption(options);
  const resolvedGroupId = parsePositiveInt(options.groupId);
  const expanded = [...baseIdentities];
  const usernames = [
    ...new Set(
      baseIdentities
        .map((item) => String(item.studentId ?? item.username ?? "").trim())
        .filter(Boolean),
    ),
  ];

  if (scope.groupMembers) {
    const groupModel = options.groupModel || (await getDefaultGroupModel());
    if (resolvedGroupId != null) {
      const members = await groupModel.getGroupMembers(resolvedGroupId, resolvedCourseId);
      for (const m of members || []) {
        expanded.push({
          username: m.student_id,
          studentId: m.student_id,
          name: m.name || null,
          role: "student",
        });
      }
    } else {
      for (const username of usernames) {
        const teammates = await groupModel.getTeammatesByStudent(username, resolvedCourseId);
        for (const m of teammates || []) {
          expanded.push({
            username: m.student_id,
            studentId: m.student_id,
            name: m.name || null,
            role: "student",
          });
        }
      }
    }
  }

  if (scope.classmates) {
    const courseModel = options.courseModel || (await getDefaultCourseModel());
    if (resolvedCourseId != null) {
      const classmates = await courseModel.getClassmatesByStudent(null, {
        courseId: resolvedCourseId,
        includeDropped: scope.includeDropped,
      });
      for (const c of classmates || []) {
        expanded.push({
          username: c.student_id,
          studentId: c.student_id,
          name: c.name || null,
          role: c.role || "student",
        });
      }
    } else {
      for (const username of usernames) {
        const classmates = await courseModel.getClassmatesByStudent(username, {
          courseId: null,
          includeDropped: scope.includeDropped,
        });
        for (const c of classmates || []) {
          expanded.push({
            username: c.student_id,
            studentId: c.student_id,
            name: c.name || null,
            role: c.role || "student",
          });
        }
      }
    }
  }

  if (scope.teachers) {
    const courseModel = options.courseModel || (await getDefaultCourseModel());
    if (resolvedCourseId != null) {
      const teachers = await courseModel.getCourseTeachers(resolvedCourseId);
      for (const t of teachers || []) {
        expanded.push({
          username: t.teacher_id,
          studentId: t.teacher_id,
          name: t.name || null,
          role: "teacher",
        });
      }
    } else {
      for (const username of usernames) {
        const teachers = await courseModel.getCourseTeachersByStudent(username, null);
        for (const t of teachers || []) {
          expanded.push({
            username: t.teacher_id,
            studentId: t.teacher_id,
            name: t.name || null,
            role: "teacher",
          });
        }
      }
    }
  }

  return deduplicateIdentities(expanded);
}

/**
 * 依單一或多個帳號識別資訊（及可選組員／同學搜尋範圍與正則敏感資料開關），對文字進行去識別化並回傳統計報告
 *
 * @param {string|null|undefined} text 待去識別化的文字內容
 * @param {string|number|object|Array<string|number|object>} accountIdentifier 帳號識別資訊或陣列
 * @param {object} [options]
 * @returns {Promise<{ text: string, masked: boolean, counts: { name: number, studentId: number, email: number, twPhone: number, twNationalId: number, ncuStudentId: number } }>}
 */
export async function deidentifyTextForAccountWithReport(text, accountIdentifier, options = {}) {
  const identifiers = Array.isArray(accountIdentifier) ? accountIdentifier : [accountIdentifier];
  if (identifiers.length === 0) {
    throw new Error("缺少帳號識別資訊，無法執行去識別化");
  }

  // 先驗證所有識別參數格式，避免空白文字掩蓋呼叫端傳參錯誤
  for (const item of identifiers) {
    if (!extractIdentifierInfo(item)) {
      throw new Error("缺少帳號識別資訊，無法執行去識別化");
    }
  }

  if (text == null || text === "") {
    return { text: "", masked: false, counts: createEmptyCounts() };
  }
  if (typeof text !== "string") {
    throw new TypeError("待去識別化的內容必須為字串");
  }

  const resolvedIdentities = await resolveScopedIdentities(accountIdentifier, options);
  return deidentifyTextWithReport(text, resolvedIdentities, options);
}

/**
 * 依單一或多個帳號識別資訊（及可選組員／同學搜尋範圍與正則敏感資料開關），回傳去識別化後的文字內容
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
