const DEFAULT_OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

/**
 * 取得目前 AI 部署模式：
 * - "cloud"（預設）：雲端 AI，送出前需執行去識別化
 * - "local"：地端 AI，不需上雲，略過去識別化
 */
export function getAiDeploymentMode(overrideMode = null) {
  const raw = String(overrideMode ?? process.env.AI_DEPLOYMENT_MODE ?? "cloud")
    .trim()
    .toLowerCase();
  return raw === "local" ? "local" : "cloud";
}

/**
 * 判斷本次 AI 呼叫是否屬於需上雲的目標（保留未來依功能或課程動態切換地端／雲端的彈性）
 */
export function isCloudAiTarget(options = {}) {
  if (typeof options.isCloudAi === "boolean") return options.isCloudAi;
  return getAiDeploymentMode(options.deploymentMode) === "cloud";
}

export const OpenAiHelper = {
  getDeploymentMode(overrideMode = null) {
    return getAiDeploymentMode(overrideMode);
  },

  isCloudTarget(options = {}) {
    return isCloudAiTarget(options);
  },

  async chat(messages, options = {}) {
    const cloudTarget = isCloudAiTarget(options);
    const key = process.env.OPENAI_API_KEY;
    if (cloudTarget && !key) throw new Error("OPENAI_API_KEY 未設定");

    const apiUrl = options.apiUrl || process.env.OPENAI_API_URL || DEFAULT_OPENAI_API_URL;
    const body = {
      model: options.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages,
    };
    if (options.jsonMode) {
      body.response_format = { type: "json_object" };
    }

    const headers = {
      "Content-Type": "application/json",
    };
    if (key) {
      headers.Authorization = `Bearer ${key}`;
    }

    const res = await fetch(apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error?.message || `OpenAI 請求失敗 (${res.status})`);
    }
    return data.choices?.[0]?.message?.content || "";
  },
};
