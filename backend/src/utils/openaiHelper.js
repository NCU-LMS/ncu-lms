import { currentRequestInfo } from "./requestContext.js";
import { formatLocal } from "./apiLogFile.js";
import { featureLabelFor } from "../config/monitorRules.js";
import { AdminMonitorModel } from "../models/adminMonitorModel.js";

const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

/**
 * 記下這次呼叫用掉的 token，給管理員的 AI 用量頁使用；寫入失敗不影響 AI 功能本身。
 * 使用者與功能從目前的請求推得（utils/requestContext.js），不用每個呼叫端自己傳。
 */
function recordUsage({ startedAt, model, usage, success, errorMessage, feature }) {
  const info = currentRequestInfo();
  const route = info?.route || "";
  AdminMonitorModel.insertAiUsage({
    createdAt: formatLocal(startedAt),
    model: model || "",
    feature: feature || (info ? featureLabelFor(info.method, route) : null) || route || "（非請求觸發）",
    route,
    username: info?.username || "",
    role: info?.role || "",
    promptTokens: usage?.prompt_tokens || 0,
    cachedTokens: usage?.prompt_tokens_details?.cached_tokens || 0,
    completionTokens: usage?.completion_tokens || 0,
    totalTokens: usage?.total_tokens || 0,
    durationMs: Date.now() - startedAt.getTime(),
    success,
    errorMessage: errorMessage ? String(errorMessage).slice(0, 500) : null,
  }).catch((e) => console.warn("[ai-usage] 寫入失敗：", e?.message || e));
}

export const OpenAiHelper = {
  /**
   * @param {Array} messages
   * @param {{ jsonMode?: boolean, feature?: string }} options feature 可指定 AI 用量頁顯示的功能名稱，預設依 API 判斷
   */
  async chat(messages, options = {}) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("OPENAI_API_KEY 未設定");

    const body = {
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages,
    };
    if (options.jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const startedAt = new Date();
    let res;
    try {
      res = await fetch(OPENAI_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
    } catch (e) {
      recordUsage({ startedAt, model: body.model, success: false, errorMessage: e?.message || e, feature: options.feature });
      throw e;
    }

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message = data.error?.message || `OpenAI 請求失敗 (${res.status})`;
      recordUsage({ startedAt, model: body.model, usage: data.usage, success: false, errorMessage: message, feature: options.feature });
      throw new Error(message);
    }
    recordUsage({ startedAt, model: data.model || body.model, usage: data.usage, success: true, feature: options.feature });
    return data.choices?.[0]?.message?.content || "";
  }
};
