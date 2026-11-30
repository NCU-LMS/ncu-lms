const OPENAI_API_URL = "https://api.openai.com/v1/chat/completions";

export const OpenAiHelper = {
  /**
   * 呼叫 OpenAI Chat Completions API，回傳完整的 assistant message 物件
   * （包含 content 與可選的 tool_calls），供一般對話與 MCP Tool Calling 共用。
   */
  async chatCompletion(messages, options = {}) {
    const key = process.env.OPENAI_API_KEY;
    if (!key) throw new Error("OPENAI_API_KEY 未設定");

    const body = {
      model: options.model || process.env.OPENAI_MODEL || "gpt-4o-mini",
      messages,
    };

    if (options.jsonMode) {
      body.response_format = { type: "json_object" };
    }
    if (Array.isArray(options.tools) && options.tools.length > 0) {
      body.tools = options.tools;
      body.tool_choice = options.toolChoice || "auto";
    }
    if (typeof options.temperature === "number") {
      body.temperature = options.temperature;
    }

    const res = await fetch(OPENAI_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error?.message || `OpenAI 請求失敗 (${res.status})`);
    }
    const message = data.choices?.[0]?.message;
    if (!message) {
      throw new Error("OpenAI 未回傳有效訊息");
    }
    return message;
  },

  async chat(messages, options = {}) {
    const message = await this.chatCompletion(messages, options);
    return message?.content || "";
  },
};
