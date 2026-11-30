import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { OpenAiHelper } from "../utils/openaiHelper.js";

const DEFAULT_MAX_TOOL_ROUNDS = 6;
const MAX_TOOL_OUTPUT_CHARS = 18000;

function toOpenAiToolDefinition(mcpTool) {
  const schema =
    mcpTool.inputSchema && typeof mcpTool.inputSchema === "object"
      ? { ...mcpTool.inputSchema }
      : { type: "object", properties: {} };

  // OpenAI function parameters 不需要 JSON Schema 的 $schema 欄位
  delete schema.$schema;
  if (!schema.type) schema.type = "object";
  if (!schema.properties) schema.properties = {};

  return {
    type: "function",
    function: {
      name: mcpTool.name,
      description: mcpTool.description || mcpTool.title || mcpTool.name,
      parameters: schema,
    },
  };
}

function formatMcpCallResult(result) {
  const blocks = Array.isArray(result?.content) ? result.content : [];
  const textParts = blocks
    .filter((block) => block?.type === "text" && typeof block.text === "string")
    .map((block) => block.text);

  const combined = textParts.length > 0 ? textParts.join("\n") : JSON.stringify(result ?? {});
  if (combined.length <= MAX_TOOL_OUTPUT_CHARS) return combined;
  return `${combined.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n…（工具回傳內容過長，已截斷）`;
}

function parseToolArguments(rawArgs) {
  if (rawArgs == null || rawArgs === "") return { ok: true, value: {} };
  if (typeof rawArgs === "object") return { ok: true, value: rawArgs };
  try {
    const parsed = JSON.parse(rawArgs);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return { ok: true, value: parsed };
    }
    return { ok: false, error: "工具參數必須為 JSON 物件" };
  } catch {
    return { ok: false, error: "工具參數 JSON 格式無效" };
  }
}

/**
 * 共用的內嵌式 MCP Client 與 OpenAI Tool Calling 協作引擎。
 * 後續其他 AI 功能（如作業解惑、討論區 AI 等）只要傳入對應的 MCP Server 即可復用。
 */
export const McpAgentClient = {
  async runWithServer({
    mcpServer,
    messages,
    maxToolRounds = DEFAULT_MAX_TOOL_ROUNDS,
    temperature,
    model,
    openAiHelper = OpenAiHelper,
  }) {
    if (!mcpServer) throw new Error("必須提供 mcpServer 實例");
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new Error("必須提供有效的對話 messages");
    }

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client(
      {
        name: "eeclass-ai-mcp-client",
        version: "1.0.0",
      },
      {
        capabilities: {},
      },
    );

    const usedTools = [];

    try {
      await mcpServer.connect(serverTransport);
      await mcpClient.connect(clientTransport);

      const { tools: mcpTools = [] } = await mcpClient.listTools();
      const openAiTools = mcpTools.map(toOpenAiToolDefinition);

      const workingMessages = messages.map((m) => ({ ...m }));

      for (let round = 0; round < maxToolRounds; round++) {
        const assistantMessage = await openAiHelper.chatCompletion(workingMessages, {
          tools: openAiTools,
          toolChoice: openAiTools.length > 0 ? "auto" : undefined,
          temperature,
          model,
        });

        const toolCalls = Array.isArray(assistantMessage.tool_calls)
          ? assistantMessage.tool_calls
          : [];

        if (toolCalls.length === 0) {
          return {
            reply: assistantMessage.content || "",
            usedTools,
          };
        }

        workingMessages.push({
          role: "assistant",
          content: assistantMessage.content ?? null,
          tool_calls: toolCalls,
        });

        for (const toolCall of toolCalls) {
          const toolName = toolCall?.function?.name || "";
          const parsed = parseToolArguments(toolCall?.function?.arguments);

          let toolOutputText;
          let isError = false;

          if (!parsed.ok) {
            isError = true;
            toolOutputText = JSON.stringify({ error: parsed.error });
          } else {
            try {
              const callResult = await mcpClient.callTool({
                name: toolName,
                arguments: parsed.value,
              });
              isError = Boolean(callResult?.isError);
              toolOutputText = formatMcpCallResult(callResult);
            } catch (err) {
              isError = true;
              toolOutputText = JSON.stringify({
                error: err?.message || `呼叫工具 ${toolName} 失敗`,
              });
            }
          }

          usedTools.push({ name: toolName, isError });
          workingMessages.push({
            role: "tool",
            tool_call_id: toolCall.id,
            content: toolOutputText,
          });
        }
      }

      // 達到工具呼叫輪次上限時，不再提供 tools，請模型根據目前已取得的資料統整回答
      workingMessages.push({
        role: "system",
        content: "已達資料查詢次數上限，請直接根據上方工具已取得的課程資料，用繁體中文簡潔回答使用者問題。",
      });
      const finalMessage = await openAiHelper.chatCompletion(workingMessages, {
        temperature,
        model,
      });

      return {
        reply: finalMessage.content || "",
        usedTools,
      };
    } finally {
      await Promise.allSettled([mcpClient.close(), mcpServer.close()]);
    }
  },
};
