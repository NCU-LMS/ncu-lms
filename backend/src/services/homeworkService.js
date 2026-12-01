import { pool } from "../config/db.js";
import { HomeworkModel } from "../models/homeworkModel.js";
import { appendSubmissionHistory } from "../utils/dbHistoryLogger.js";
import { NotificationService, previewText, wantsNotification } from "./notificationService.js";

const GRADED_UNSUBMIT_MESSAGE = "老師已批改此份作業，無法收回";
const GRADED_RESUBMIT_MESSAGE = "老師已批改此份作業，無法再修改或重新繳交";

/** 學生操作被規則擋下的錯誤，controller 依 status 回 400 */
function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function deadlineIsInFuture(value) {
  if (value == null || value === "") return false;
  const date = value instanceof Date ? value : new Date(String(value).replace(" ", "T"));
  return !Number.isNaN(date.getTime()) && date.getTime() > Date.now();
}

function toBool(value) {
  return value === true || value === "true" || value === "1";
}

/** 已過截止且老師沒開放補交，才擋下繳交 / 收回 */
function isClosedForSubmission(homework) {
  if (!homework?.deadline || homework.allow_late_submission) return false;
  return new Date() > new Date(homework.deadline);
}

function decodeUploadName(file) {
  return Buffer.from(file.originalname, "latin1").toString("utf8");
}

function parseJsonArray(raw) {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw) {
  if (!raw) return {};
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function resolveAttachmentSensitiveFlag(bodyData, index) {
  const flags = parseJsonArray(bodyData?.attachmentSensitiveFlags);
  if (flags.length > index && flags[index] !== undefined) {
    return toBool(flags[index]);
  }
  return toBool(bodyData?.containsSensitiveData);
}

function resolveSubmissionFileSensitiveFlag(fileSensitiveFlags, index, defaultSensitive = false) {
  if (Array.isArray(fileSensitiveFlags) && fileSensitiveFlags[index] !== undefined) {
    return toBool(fileSensitiveFlags[index]);
  }
  if (fileSensitiveFlags && typeof fileSensitiveFlags === "object") {
    const key = String(index);
    if (key in fileSensitiveFlags) return toBool(fileSensitiveFlags[key]);
  }
  return toBool(defaultSensitive);
}

function storedFilesFromSubmission(existing, questionCount) {
  const parsed = parseJsonArray(existing?.files_json);
  const files = parsed.map((item) => (item && item.file_path ? item : null));
  if (!files.some(Boolean) && existing?.file_path) {
    files[0] = { file_name: existing.file_name || "附件", file_path: existing.file_path };
  }
  while (files.length < questionCount) files.push(null);
  return files.slice(0, Math.max(questionCount, files.length));
}

export const HomeworkService = {
  // 老師發布作業
  async publishHomework(courseId, bodyData, files, actorUsername = null) {
    const {
      title,
      deadline,
      description,
      questions,
      isGroupHomework,
      allowLateSubmission,
      containsSensitiveData,
      deidentifyClassmates,
    } = bodyData;
    const groupHomework = toBool(isGroupHomework);
    const hwSensitive = toBool(containsSensitiveData);
    const hwDeidentifyClassmates = toBool(deidentifyClassmates);
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const hwId = await HomeworkModel.createHomework(
        connection,
        courseId,
        title,
        deadline,
        description,
        toBool(isGroupHomework),
        toBool(allowLateSubmission),
        hwSensitive,
        hwDeidentifyClassmates,
      );

      const mainFiles = (files || []).filter((f) => f.fieldname === "homework_files" || f.fieldname === "homework_file");
      const attachments = mainFiles.map((file, index) => ({
        file_name: Buffer.from(file.originalname, "latin1").toString("utf8"),
        file_path: `/uploads/${file.filename}`,
        contains_sensitive_data: hwSensitive || resolveAttachmentSensitiveFlag(bodyData, index),
      }));

      await HomeworkModel.updateHomeworkAttachments(connection, hwId, JSON.stringify(attachments));

      if (questions) {
        const parsedQuestions = JSON.parse(questions);
        await HomeworkModel.createQuestions(connection, hwId, parsedQuestions);
      }

      await connection.commit();

      if (wantsNotification(bodyData.notify)) {
        try {
          const courseCode = String(courseId);
          await NotificationService.notifyByCourseCode({
            courseCode,
            type: "homework",
            refId: hwId,
            headline: `新作業：${title}`,
            message: previewText(description),
            excludeUsername: actorUsername,
            linkPath: groupHomework
              ? `/course/${courseCode}/group`
              : `/course/${courseCode}/homework/${hwId}`,
          });
        } catch (notifyError) {
          console.error("[notify] 作業通知失敗", notifyError?.message || notifyError);
        }
      }

      return hwId;
    } catch (error) {
      if (connection) await connection.rollback();
      throw error;
    } finally {
      if (connection) connection.release();
    }
  },

  // 獲取作業列表 (依據身分附加繳交狀態或批改統計)
  async getCourseHomeworks(courseId, role, userId) {
    const homeworks = await HomeworkModel.getHomeworksByCourse(
      courseId,
      role === "teacher" || role === "ta",
    );

    if (role === 'student' && userId) {
      for (let hw of homeworks) {
        const sub = await HomeworkModel.getStudentSubmission(hw.id, userId);
        if (sub && sub.is_submitted) {
          hw.submissionId = sub.id;
          hw.score = sub.score;
          hw.feedback = sub.feedback;
        }
      }
    } else if (role === "teacher" || role === "ta") {
      for (let hw of homeworks) {
        const stats = await HomeworkModel.getHomeworkStats(hw.id);
        hw.submitCount = stats.submitCount || 0;
        hw.gradedCount = stats.gradedCount || 0;
      }
    }
    return homeworks;
  },

  // 獲取單一作業詳情
  async getHomeworkDetail(hwId) {
    const hw = await HomeworkModel.getHomeworkById(hwId);
    if (!hw) return null;

    let attachments = [];
    try {
      if (hw.attachments_json) attachments = JSON.parse(hw.attachments_json);
    } catch {
      attachments = [];
    }
    hw.attachments = Array.isArray(attachments) ? attachments : [];
    hw.attachment_url = hw.attachments[0]?.file_path || null;

    const questions = await HomeworkModel.getQuestionsByHomework(hwId);
    hw.questions = questions.map((q) => ({
      ...q,
      questionOrder: q.question_order,
      answerFormat: q.answer_format,
      hasAttachment: Boolean(q.has_attachment),
      filePath: q.file_path,
      fileName: q.file_name,
      discussionPrompt: q.discussion_prompt || "",
    }));

    return hw;
  },

  // 學生繳交作業
  async submitHomework(
    hwId,
    studentId,
    answerText,
    files = [],
    removeFileIndexes = [],
    groupId = null,
    sensitivityOptions = {},
  ) {
    const homework = await HomeworkModel.getHomeworkById(hwId);
    if (groupId === null && homework?.is_group_homework) {
      throw new Error("小組作業請從小組專區繳交");
    }
    if (groupId !== null && !homework?.is_group_homework) {
      throw new Error("這不是小組作業");
    }
    if (isClosedForSubmission(homework)) {
      throw new Error("已超過繳交截止時間，無法繳交作業");
    }

    const questions = await HomeworkModel.getQuestionsByHomework(hwId);
    const existing = await HomeworkModel.getStudentSubmission(hwId, studentId, groupId);
    if (existing?.graded_at) throw badRequest(GRADED_RESUBMIT_MESSAGE);
    const storedFiles = storedFilesFromSubmission(existing, questions.length);
    const removeSet = new Set(
      (Array.isArray(removeFileIndexes) ? removeFileIndexes : [])
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0),
    );
    for (const index of removeSet) {
      if (index < storedFiles.length) storedFiles[index] = null;
    }

    const fileSensitiveFlags =
      sensitivityOptions && typeof sensitivityOptions === "object" && !Array.isArray(sensitivityOptions)
        ? parseJsonObject(sensitivityOptions.fileSensitiveFlags)
        : {};
    const defaultSensitive = toBool(sensitivityOptions?.containsSensitiveData);

    for (const file of files || []) {
      const match = /^qfile_(\d+)$/.exec(file.fieldname || "");
      const index = match ? Number(match[1]) : storedFiles.findIndex((item) => !item);
      const target = index >= 0 ? index : storedFiles.length;
      storedFiles[target] = {
        file_name: decodeUploadName(file),
        file_path: `/uploads/${file.filename}`,
        contains_sensitive_data: resolveSubmissionFileSensitiveFlag(
          fileSensitiveFlags,
          target,
          defaultSensitive,
        ),
      };
    }

    // 保留未重新上傳的舊檔案時，允許透過 fileSensitiveFlags 更新其敏感資料標記
    for (const [key, flagVal] of Object.entries(fileSensitiveFlags)) {
      const idx = Number(key);
      if (Number.isInteger(idx) && idx >= 0 && storedFiles[idx]) {
        storedFiles[idx] = {
          ...storedFiles[idx],
          contains_sensitive_data: toBool(flagVal),
        };
      }
    }

    const trimmedAnswerText = typeof answerText === "string" ? answerText.trim() : "";
    let hasNonEmptyText = false;
    if (trimmedAnswerText) {
      const parsed = parseJsonArray(trimmedAnswerText);
      hasNonEmptyText = parsed.length
        ? parsed.some((item) => String(item ?? "").trim() !== "")
        : trimmedAnswerText.length > 0;
    }
    const hasFile = storedFiles.some(Boolean);
    if (!hasNonEmptyText && !hasFile) {
      throw new Error("不能繳交空內容");
    }

    const firstFile = storedFiles.find(Boolean) || null;
    // 鎖住這份繳交再檢查與寫入：老師的批改會等這裡寫完，檢查完才被批改的答案也不會被覆蓋
    let subId;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const { graded } = await HomeworkModel.lockSubmissionForUpdate(
        hwId,
        studentId,
        connection,
        groupId,
      );
      if (graded) throw badRequest(GRADED_RESUBMIT_MESSAGE);
      subId = await HomeworkModel.saveSubmissionPayload(
        hwId,
        studentId,
        answerText,
        JSON.stringify(storedFiles),
        firstFile?.file_name || null,
        firstFile?.file_path || null,
        groupId,
        connection,
        defaultSensitive,
      );
      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    await appendSubmissionHistory(subId, "submit", {
      studentId,
      hasFile,
      fileName: firstFile?.file_name || null,
      answerText: answerText || "",
      answers: parseJsonArray(answerText),
      files: storedFiles,
    });

    return subId;
  },

  // 老師更新作業
  async updateHomework(hwId, bodyData, files, actorUsername = null) {
    const {
      title,
      deadline,
      description,
      questions,
      isGroupHomework,
      allowLateSubmission,
      containsSensitiveData,
      deidentifyClassmates,
    } = bodyData;
    const existing = await HomeworkModel.getHomeworkById(hwId);
    if (!existing) throw new Error("找不到作業");

    const nextContainsSensitiveData =
      containsSensitiveData === undefined
        ? Boolean(existing.contains_sensitive_data)
        : toBool(containsSensitiveData);
    const nextDeidentifyClassmates =
      deidentifyClassmates === undefined
        ? Boolean(existing.deidentify_classmates)
        : toBool(deidentifyClassmates);

    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();

      const nextDeadline = deadline ?? existing.deadline;
      await HomeworkModel.updateHomeworkById(connection, hwId, {
        title: title ?? existing.title,
        deadline: nextDeadline,
        description: description !== undefined ? description : existing.description,
        isGroupHomework:
          isGroupHomework === undefined ? Boolean(existing.is_group_homework) : toBool(isGroupHomework),
        allowLateSubmission:
          allowLateSubmission === undefined ? Boolean(existing.allow_late_submission) : toBool(allowLateSubmission),
        containsSensitiveData: nextContainsSensitiveData,
        deidentifyClassmates: nextDeidentifyClassmates,
        resetGradeNotice: deadlineIsInFuture(nextDeadline),
      });

      const mainFiles = (files || []).filter((f) => f.fieldname === "homework_files" || f.fieldname === "homework_file");
      const previous = parseJsonArray(existing.attachments_json);
      const keepRaw = bodyData.keepAttachments;
      const keepSensitiveMap = parseJsonObject(bodyData.keepAttachmentSensitiveMap);
      let kept = previous;
      if (keepRaw != null && keepRaw !== "") {
        const keepPaths = new Set(parseJsonArray(keepRaw).map((item) => String(item)));
        kept = previous.filter((item) => keepPaths.has(String(item?.file_path || "")));
      }
      if (Object.keys(keepSensitiveMap).length > 0) {
        kept = kept.map((item) => {
          const p = String(item?.file_path || "");
          return p in keepSensitiveMap
            ? { ...item, contains_sensitive_data: toBool(keepSensitiveMap[p]) }
            : item;
        });
      }
      if (mainFiles.length > 0 || (keepRaw != null && keepRaw !== "") || Object.keys(keepSensitiveMap).length > 0) {
        const added = mainFiles.map((file, index) => ({
          file_name: decodeUploadName(file),
          file_path: `/uploads/${file.filename}`,
          contains_sensitive_data: resolveAttachmentSensitiveFlag(bodyData, index),
        }));
        await HomeworkModel.updateHomeworkAttachments(connection, hwId, JSON.stringify([...kept, ...added]));
      }

      if (questions) {
        const parsedQuestions = JSON.parse(questions);
        await HomeworkModel.syncQuestions(connection, hwId, parsedQuestions);
      }

      await connection.commit();

      if (wantsNotification(bodyData.notify)) {
        try {
          const courseCode = String(existing.course_id);
          const nextTitle = title ?? existing.title;
          const nextDescription = description !== undefined ? description : existing.description;
          await NotificationService.notifyByCourseCode({
            courseCode,
            type: "homework",
            refId: hwId,
            headline: `作業已更新：${nextTitle}`,
            message: previewText(nextDescription),
            excludeUsername: actorUsername,
            linkPath: `/course/${courseCode}/homework/${hwId}`,
          });
        } catch (notifyError) {
          console.error("[notify] 作業更新通知失敗", notifyError?.message || notifyError);
        }
      }
    } catch (error) {
      if (connection) await connection.rollback();
      throw error;
    } finally {
      if (connection) connection.release();
    }
  },

  // 老師刪除作業
  async deleteHomework(hwId) {
    const existing = await HomeworkModel.getHomeworkById(hwId);
    if (!existing) throw new Error("找不到作業");
    await HomeworkModel.deleteSubmissionsByHomeworkId(hwId);
    await HomeworkModel.deleteQuestionsByHomeworkId(null, hwId);
    await pool.execute(
      "DELETE FROM notifications WHERE type = 'homework_grade' AND ref_id = ?",
      [String(hwId)],
    );
    await HomeworkModel.deleteHomeworkById(hwId);
  },

  // 學生收回作業：保留原本作答與檔案，僅標記為未繳交；已批改就不能收回
  async unsubmitHomework(hwId, studentId, groupId = null) {
    const homework = await HomeworkModel.getHomeworkById(hwId);
    if (!homework) throw badRequest("找不到作業");
    if (groupId === null && homework?.is_group_homework) {
      throw new Error("小組作業請從小組專區處理");
    }
    if (groupId !== null && !homework?.is_group_homework) {
      throw new Error("這不是小組作業");
    }
    if (isClosedForSubmission(homework)) {
      throw badRequest("已超過繳交截止時間，無法收回作業");
    }

    const sub = await HomeworkModel.getStudentSubmission(hwId, studentId, groupId);
    if (!sub || !sub.is_submitted) throw badRequest("作業尚未繳交，無需收回");
    if (sub.graded_at) throw badRequest(GRADED_UNSUBMIT_MESSAGE);

    // 學生頁面可能停留很久，檢查完到真正收回之間老師仍可能剛好批改，由 UPDATE 條件把關
    const unsubmitted = await HomeworkModel.markSubmissionUnsubmitted(
      hwId,
      studentId,
      groupId,
    );
    if (!unsubmitted) throw badRequest(GRADED_UNSUBMIT_MESSAGE);
    await appendSubmissionHistory(sub.id, "unsubmit", { studentId });
  },

  // 老師批改作業
  async gradeSubmission(submissionId, score, feedback, gradedDetails) {
    await HomeworkModel.updateGrade(submissionId, score, feedback, gradedDetails);
    await appendSubmissionHistory(submissionId, "teacher_grade", {
      score: score ?? null,
      feedback: feedback ?? null,
      gradedDetails: gradedDetails || null,
    });
  },

  // 取得作業歷程 (含作業基本資料與所有事件)
  async getSubmissionHistory(submissionId) {
    const submission = await HomeworkModel.getSubmissionDetail(submissionId);
    if (!submission) return null;

    const historyRows = await HomeworkModel.getSubmissionHistoryLogs(submissionId);
    const history = historyRows.map((r) => {
      let payload = {};
      try { payload = r.payloadJson ? JSON.parse(r.payloadJson) : {}; } catch {}
      return { id: r.id, eventType: r.eventType, createdAt: r.createdAt, payload };
    });

    return {
      submission,
      finalAiScore: submission.ai_estimated_score,
      history,
    };
  }
};
