import { AsyncLocalStorage } from "node:async_hooks";

/**
 * 讓同一個請求底下的程式（例如 OpenAiHelper）不用層層傳參數，也能知道是誰、從哪支 API 呼叫的。
 */
const storage = new AsyncLocalStorage();

export function runWithRequest(req, fn) {
  return storage.run({ req }, fn);
}

export function currentRequest() {
  return storage.getStore()?.req || null;
}

const ID_SEGMENT = /^(\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/**
 * 把實際網址還原成路由樣板，例如 /api/courses/CE1001/ai-assistant/ask → /api/courses/:course/ai-assistant/ask。
 *
 * req.route.path 只有子路由那一段，前面掛載點的部分（req.baseUrl）是實際值，而且出錯交給 errorHandler 時會被清空，
 * 所以改用 originalUrl 扣掉子路由的段數來取得掛載點，再把裡面的課程代碼與數字 id 換成參數名稱。
 * Express 比對路由不分大小寫，掛載點那段一律轉小寫，/API/Auth/login 才會跟 /api/auth/login 算成同一支。
 * 沒有對到任何路由（404、在 authMiddleware 就被擋下）時回傳 null。
 */
export function routePattern(req) {
  const routePath = req.route?.path;
  if (typeof routePath !== "string") return null;

  const urlSegs = String(req.originalUrl || "").split("?")[0].split("/").filter(Boolean);
  const routeSegs = routePath.split("/").filter(Boolean);
  const baseSegs = urlSegs.slice(0, Math.max(0, urlSegs.length - routeSegs.length)).map((seg, i, all) => {
    // 課程底下的子路由都掛在 /api/courses/:courseCode（或 :courseId）上
    if (i === 2 && all[0] === "api" && all[1] === "courses") return ":course";
    return ID_SEGMENT.test(seg) ? ":id" : seg.toLowerCase();
  });
  return "/" + [...baseSegs, ...routeSegs].join("/");
}

/** 目前請求的使用者資訊與路由樣板；不在請求內（例如排程）時回傳 null */
export function currentRequestInfo() {
  const req = currentRequest();
  if (!req) return null;
  return {
    method: req.method,
    route: routePattern(req),
    username: req.user?.username || null,
    role: req.user?.role || null,
  };
}
