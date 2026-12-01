import { DiscussionService } from "../services/discussionService.js";

export const DiscussionController = {
  async getCourseDiscussions(req, res) {
    try {
      const rooms = await DiscussionService.getCourseDiscussions(req.params.courseCode);
      res.json(rooms);
    } catch (error) {
      const msg = error.message || "";
      if (msg.includes("找不到")) {
        return res.status(404).json({ message: msg || "讀取討論區失敗" });
      }
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async createRoom(req, res) {
    try {
      const {
        course_code,
        title,
        content,
        ai_prompt,
        containsSensitiveData,
        file_contains_sensitive_data,
        deidentifyClassmates,
        deidentify_classmates,
      } = req.body;
      if (!course_code || !title) return res.status(400).json({ message: "缺少必要參數" });

      const rawSensitive = containsSensitiveData ?? file_contains_sensitive_data;
      const isSensitive = rawSensitive === true || rawSensitive === "true" || rawSensitive === "1";
      const isStaff = ["teacher", "ta"].includes(req.user?.role);
      const rawDeidentify = deidentifyClassmates ?? deidentify_classmates;
      const shouldDeidentifyClassmates =
        isStaff && (rawDeidentify === true || rawDeidentify === "true" || rawDeidentify === "1");

      await DiscussionService.createDiscussion(
        course_code,
        title,
        content,
        ai_prompt,
        req.file,
        req.user?.username,
        isSensitive,
        shouldDeidentifyClassmates,
      );
      res.json({ message: "討論區建立成功" });
    } catch (error) {
      const msg = error.message || "";
      if (msg.includes("只允許") || msg.includes("不允許") || msg.includes("PDF")) {
        return res.status(400).json({ message: msg });
      }
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async updateRoom(req, res) {
    try {
      const {
        title,
        content,
        ai_prompt,
        clearFile,
        containsSensitiveData,
        file_contains_sensitive_data,
        deidentifyClassmates,
        deidentify_classmates,
      } = req.body;
      const rawSensitive = containsSensitiveData ?? file_contains_sensitive_data;
      const nextSensitive =
        rawSensitive === undefined
          ? undefined
          : rawSensitive === true || rawSensitive === "true" || rawSensitive === "1";
      const rawDeidentify = deidentifyClassmates ?? deidentify_classmates;
      const nextDeidentify =
        rawDeidentify === undefined
          ? undefined
          : rawDeidentify === true || rawDeidentify === "true" || rawDeidentify === "1";
      await DiscussionService.updateDiscussion(req.params.id, {
        title,
        content,
        aiPrompt: ai_prompt,
        file: req.file,
        clearFile,
        containsSensitiveData: nextSensitive,
        deidentifyClassmates: nextDeidentify,
      });
      res.json({ message: "討論主題已更新" });
    } catch (error) {
      const msg = error.message || "";
      if (msg.includes("找不到")) return res.status(404).json({ message: msg });
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async updateThread(req, res) {
    try {
      await DiscussionService.updateThread(
        req.params.threadId,
        req.user.username,
        req.user.role,
        req.body?.content,
      );
      res.json({ message: "留言已更新" });
    } catch (error) {
      const msg = error.message || "";
      if (msg === "權限不足") return res.status(403).json({ message: msg });
      if (msg.includes("找不到") || msg.includes("不能為空") || msg.includes("無法修改")) {
        return res.status(400).json({ message: msg });
      }
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async deleteThread(req, res) {
    try {
      await DiscussionService.deleteThread(req.params.threadId, req.user.username, req.user.role);
      res.json({ message: "留言已刪除" });
    } catch (error) {
      const msg = error.message || "";
      if (msg === "權限不足") return res.status(403).json({ message: msg });
      if (msg.includes("找不到")) return res.status(404).json({ message: msg });
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async deleteRoom(req, res) {
    try {
      await DiscussionService.deleteDiscussion(req.params.id);
      res.json({ message: "刪除成功" });
    } catch {
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },

  async getRoomThreads(req, res) {
    try {
      const result = await DiscussionService.getRoomAndThreads(req.params.roomId);
      res.json(result);
    } catch {
      res.status(500).json({ message: "讀取內容失敗" });
    }
  },

  async addThread(req, res) {
    try {
      const { content, parent_thread_id, request_ai, containsSensitiveData } = req.body;
      if (!content) return res.status(400).json({ message: "內容不能為空" });

      const isSensitive =
        containsSensitiveData === true ||
        containsSensitiveData === "true" ||
        containsSensitiveData === "1";

      await DiscussionService.addThreadAndTriggerAI(
        req.params.roomId,
        req.user.username,
        content,
        parent_thread_id,
        request_ai === true || request_ai === "true",
        req.user.role,
        isSensitive,
      );
      res.json({ message: "發表成功" });
    } catch {
      res.status(500).json({ message: "系統發生異常，請稍後再試" });
    }
  },
};
