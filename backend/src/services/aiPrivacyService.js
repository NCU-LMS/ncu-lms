import { isCloudAiTarget } from "../utils/openaiHelper.js";
import {
  createPseudonymSession,
  deidentifyText,
  resolveScopedIdentities,
} from "../utils/deidentify.js";

/**
 * AI 上雲前去識別化統一閘道
 *
 * 設計重點：
 * 1. 透過 isCloudAiTarget 區分雲端／地端 AI：僅在上雲時啟用去識別化，
 *    切至地端 AI（AI_DEPLOYMENT_MODE=local 或單次覆寫 deploymentMode: "local"）時
 *    直接回傳原文、不額外查詢資料庫。
 * 2. 預設不匿名化教師帳號與教師姓名（excludeTeachers: true），避免老師教材、作業說明或公告中的
 *    教師署名被錯誤遮蔽；老師上傳的資料改為檢查課程修課同學名單（deidentifyClassmates: true）。
 * 3. 上雲時預設一律自動遮蔽低誤判、高敏感個資（Email、台灣手機號碼、含檢查碼驗證的台灣身分證字號）；
 *    使用者勾選 containsSensitiveData 時再額外啟用較易與一般數字重疊的中央大學 9 碼學號正則掃描。
 * 4. 上雲時預設啟用單次請求內一致性的偽匿名化（[學生A] / [學號A]、[學生B] / [學號B]），
 *    並支援同一次 AI 請求內的多個 sanitizer 共用同一個記憶體內 session，請求結束即釋放。
 */

export const CLOUD_BASELINE_PATTERNS = Object.freeze({
  email: true,
  twPhone: true,
  twNationalId: true,
});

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

async function getDefaultCourseModel() {
  const mod = await import("../models/courseModel.js");
  return mod.CourseModel;
}

function normalizeAccountIdentifiers(raw) {
  if (raw == null) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((item) => {
    if (typeof item === "string") return item.trim() !== "";
    if (typeof item === "number") return Number.isInteger(item) && item > 0;
    return Boolean(item && typeof item === "object");
  });
}

function buildPatternFlags(overrideOptions = {}, defaultContainsSensitive = false) {
  const containsSensitive =
    typeof overrideOptions.containsSensitiveData === "boolean"
      ? overrideOptions.containsSensitiveData
      : Boolean(defaultContainsSensitive);

  if (overrideOptions.patterns === false) {
    return false;
  }
  if (overrideOptions.patterns === true) {
    return true;
  }
  if (overrideOptions.patterns && typeof overrideOptions.patterns === "object") {
    return {
      ...CLOUD_BASELINE_PATTERNS,
      ncuStudentId: containsSensitive,
      ...overrideOptions.patterns,
    };
  }
  return {
    ...CLOUD_BASELINE_PATTERNS,
    ncuStudentId: containsSensitive,
  };
}

export const AiPrivacyService = {
  shouldDeidentify(options = {}) {
    return isCloudAiTarget(options);
  },

  createSession() {
    return createPseudonymSession();
  },

  /**
   * 依本次 AI 請求脈絡建立去識別化器（同一次請求只查詢一次名單，供多段文字與附件共用）
   *
   * @param {object} [context]
   * @param {string|number|object|Array} [context.accountIdentifier] 學生帳號識別資訊（老師上傳內容可不傳）
   * @param {number|null} [context.courseId] 課程 ID（courses.id）
   * @param {string|null} [context.courseCode] 課程代碼（courses.course_code）
   * @param {number|null} [context.groupId] 小組 ID（course_groups.id）
   * @param {boolean} [context.groupMembers=false] 是否納入同組組員
   * @param {boolean} [context.deidentifyClassmates=false] 是否納入同課程修課同學名單
   * @param {boolean} [context.excludeTeachers=true] 是否排除教師帳號與姓名（預設排除，不匿名化老師）
   * @param {boolean} [context.teachers=false] 是否強制納入授課教師（需同時 excludeTeachers: false）
   * @param {boolean} [context.containsSensitiveData=false] 預設是否開啟敏感資料正則搜尋
   * @param {object} [options] 額外選項（如 deploymentMode / isCloudAi / 測試用 Model 注入）
   */
  async createSanitizer(context = {}, options = {}) {
    if (!this.shouldDeidentify(options)) {
      return {
        enabled: false,
        identities: [],
        deidentifyClassmates: false,
        sanitize(text) {
          return text == null ? "" : String(text);
        },
        sanitizeMessages(messages) {
          return Array.isArray(messages) ? messages : [];
        },
      };
    }

    const courseId = parsePositiveInt(context.courseId);
    const courseCode = typeof context.courseCode === "string" && context.courseCode.trim()
      ? context.courseCode.trim()
      : null;
    const deidentifyClassmates = Boolean(context.deidentifyClassmates);
    const groupMembers = Boolean(context.groupMembers || parsePositiveInt(context.groupId));
    const excludeTeachers = context.excludeTeachers !== false;
    const includeTeachers = !excludeTeachers && Boolean(context.teachers);
    const accountIdentifiers = normalizeAccountIdentifiers(context.accountIdentifier);

    let identities = [];
    if (accountIdentifiers.length > 0) {
      identities = await resolveScopedIdentities(accountIdentifiers, {
        ...options,
        courseId,
        courseCode,
        groupId: parsePositiveInt(context.groupId),
        scope: {
          groupMembers,
          classmates: deidentifyClassmates,
          teachers: includeTeachers,
        },
        allowMissingAccount: context.allowMissingAccount ?? true,
      });
    } else if ((deidentifyClassmates || includeTeachers) && (courseId != null || courseCode)) {
      // 老師上傳之資料（作業說明／附件、公告、測驗教材、討論主題）不傳教師帳號，僅依課程查修課同學名單
      const courseModel = options.courseModel || (await getDefaultCourseModel());
      let targetCourseId = courseId;
      if (targetCourseId == null && courseCode) {
        const course = await courseModel.findCourseByCode(courseCode);
        targetCourseId = course?.id ?? null;
      }
      if (targetCourseId != null) {
        if (deidentifyClassmates) {
          const classmates = await courseModel.getClassmatesByStudent(null, {
            courseId: targetCourseId,
            includeDropped: false,
          });
          for (const c of classmates || []) {
            identities.push({
              username: c.student_id,
              studentId: c.student_id,
              name: c.name || null,
              role: c.role || "student",
            });
          }
        }
        if (includeTeachers) {
          const courseTeachers = await courseModel.getCourseTeachers(targetCourseId);
          for (const t of courseTeachers || []) {
            identities.push({
              username: t.teacher_id,
              studentId: t.teacher_id,
              name: t.name || null,
              role: "teacher",
            });
          }
        }
      }
    }

    if (excludeTeachers) {
      identities = identities.filter((item) => item?.role !== "teacher");
    }

    const defaultContainsSensitive = Boolean(context.containsSensitiveData);
    const usePseudonym =
      options.pseudonymize !== undefined
        ? Boolean(options.pseudonymize)
        : context.pseudonymize !== false;
    const pseudonymSession = usePseudonym
      ? options.pseudonymSession || context.pseudonymSession || createPseudonymSession()
      : null;

    const sanitize = (text, itemOptions = {}) => {
      if (text == null || text === "") return "";
      const patterns = buildPatternFlags(itemOptions, defaultContainsSensitive);
      const itemUsePseudonym =
        itemOptions.pseudonymize !== undefined ? Boolean(itemOptions.pseudonymize) : usePseudonym;
      const itemSession = itemUsePseudonym
        ? itemOptions.pseudonymSession || pseudonymSession || createPseudonymSession()
        : null;
      return deidentifyText(String(text), identities, {
        ...options,
        ...itemOptions,
        patterns,
        pseudonymize: itemUsePseudonym,
        pseudonymSession: itemSession,
      });
    };

    const sanitizeMessages = (messages, itemOptions = {}) => {
      if (!Array.isArray(messages)) return [];
      return messages.map((msg) => {
        if (!msg || typeof msg.content !== "string") return msg;
        return {
          ...msg,
          content: sanitize(msg.content, itemOptions),
        };
      });
    };

    return {
      enabled: true,
      identities,
      deidentifyClassmates,
      session: pseudonymSession,
      sanitize,
      sanitizeMessages,
    };
  },

  /**
   * 老師上傳資料專用便捷方法：不匿名化教師姓名與帳號，僅檢查同課程同學名單與敏感資料旗標
   */
  async createTeacherContentSanitizer(
    { courseId = null, courseCode = null, containsSensitiveData = false, pseudonymSession = null } = {},
    options = {},
  ) {
    return this.createSanitizer(
      {
        accountIdentifier: null,
        courseId,
        courseCode,
        deidentifyClassmates: true,
        excludeTeachers: true,
        containsSensitiveData: Boolean(containsSensitiveData),
        pseudonymSession,
      },
      options,
    );
  },

  async sanitizeText(text, context = {}, options = {}) {
    const sanitizer = await this.createSanitizer(context, options);
    return sanitizer.sanitize(text);
  },
};
