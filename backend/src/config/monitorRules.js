/**
 * API 監控的門檻設定（先寫死，之後要調整直接改這裡）。
 *
 * route 是「路由樣板」，由 utils/requestContext.js 的 routePattern() 產生：
 * - 路由本身的參數保留原本名稱，例如 /api/homeworks/:hwId/self-estimate
 * - 掛載點上的課程代碼統一寫成 :course，例如 /api/courses/:course/ai-assistant/ask
 *
 * 異常判斷以「每分鐘」為單位；有登入的請求以帳號計，沒登入的（例如登入、忘記密碼）以 IP 計。
 */

/**
 * 重點監控的 API：同一個帳號（或 IP）在一分鐘內超過 perMinute 次就列為異常。
 * alertOnSuccess：每一次成功都列為異常（不論次數），用在「成功一次就代表出了事」的 API。
 */
export const WATCHED_APIS = [
  // 登入相關：沒登入，以 IP 計；被嘗試的帳號另外記在 log 檔的 targetUser
  { label: "登入", method: "POST", route: "/api/auth/login", perMinute: 10 },
  // 忘記密碼第一步：寄 6 位數驗證碼到信箱。同一帳號已有 15 分鐘間隔與每日上限，
  // 這裡抓的是同一個 IP 短時間對很多信箱寄信（洗信、試探哪些信箱有帳號）
  { label: "寄送重設密碼驗證信", method: "POST", route: "/api/auth/forgot-password", perMinute: 3 },
  // 忘記密碼第二步：信箱 + 驗證碼改密碼。單一帳號輸錯 3 次會鎖定，但換帳號猜不會被擋；
  // 每次成功都是一次密碼被改，全部列出
  {
    label: "以驗證碼重設密碼",
    method: "POST",
    route: "/api/auth/reset-password",
    perMinute: 5,
    alertOnSuccess: true,
  },
  // 管理員解除忘記密碼鎖定，每次都列出供事後查核
  {
    label: "解除忘記密碼鎖定",
    method: "POST",
    route: "/api/auth/accounts/unlock-password-reset",
    perMinute: 5,
    alertOnSuccess: true,
  },

  // 會呼叫 OpenAI、花錢的功能
  { label: "課程 AI 助理提問", method: "POST", route: "/api/courses/:course/ai-assistant/ask", perMinute: 6, ai: true },
  { label: "課程 AI 作業提醒", method: "POST", route: "/api/courses/:course/ai-assistant/remind", perMinute: 6, ai: true },
  { label: "作業 AI 對話", method: "POST", route: "/api/homeworks/:hwId/questions/:questionId/ai-chat", perMinute: 6, ai: true },
  { label: "作業 AI 自我評估", method: "POST", route: "/api/homeworks/:hwId/self-estimate", perMinute: 4, ai: true },
  { label: "AI 批改（整份）", method: "POST", route: "/api/submissions/:submissionId/ai-grade", perMinute: 20, ai: true },
  { label: "AI 批改（單題）", method: "POST", route: "/api/submissions/:submissionId/questions/:questionId/ai-grade", perMinute: 30, ai: true },
  { label: "AI 批改（整批）", method: "POST", route: "/api/homeworks/:hwId/ai-grade-batch", perMinute: 2, ai: true },
  { label: "AI 出題", method: "POST", route: "/api/courses/:course/aiquizzes/generate", perMinute: 3, ai: true },
  { label: "AI 測驗作答（AI 回饋）", method: "POST", route: "/api/courses/:course/aiquizzes/:quizId/answers", perMinute: 5, ai: true },
  { label: "討論區留言（可能觸發 AI 回覆）", method: "POST", route: "/api/discussions/:roomId/threads", perMinute: 10, ai: true },

  // 上傳：塞爆硬碟
  { label: "頭貼上傳", method: "POST", route: "/api/auth/avatar", perMinute: 5 },
  { label: "作業繳交", method: "POST", route: "/api/homeworks/:hwId/submissions", perMinute: 10 },
];

/** 不分 API 的通用門檻（同一個帳號或 IP，每分鐘） */
export const GLOBAL_LIMITS = {
  /** 所有 API 加總的呼叫數 */
  callsPerMinute: 120,
  /** 401 / 403 次數：可能在試密碼或亂打沒權限的 API */
  authFailsPerMinute: 20,
  /** 500 以上的錯誤次數 */
  serverErrorsPerMinute: 10,
};

/**
 * OpenAI 模型單價（美元 / 每 100 萬 token），用來估算費用。
 * 價格會變動，請依 https://openai.com/api/pricing 更新；查不到的模型不估費用。
 * 比對時用「模型名稱開頭」，最長的先比，例如 gpt-4o-mini-2024-07-18 會對到 gpt-4o-mini。
 */
export const AI_MODEL_PRICES = {
  "gpt-4o-mini": { input: 0.15, cachedInput: 0.075, output: 0.6 },
  "gpt-4o": { input: 2.5, cachedInput: 1.25, output: 10 },
};

/** 取得某個路由樣板對應的功能名稱（AI 用量統計用） */
export function featureLabelFor(method, route) {
  const rule = WATCHED_APIS.find((r) => r.method === method && r.route === route);
  return rule?.label || null;
}
