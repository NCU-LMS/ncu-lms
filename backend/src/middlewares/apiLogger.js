import { appendApiLog, closeApiLog, formatLocal } from "../utils/apiLogFile.js";
import { runWithRequest, routePattern } from "../utils/requestContext.js";
import { AdminMonitorModel } from "../models/adminMonitorModel.js";

/**
 * 記錄每個 /api 請求：
 * 1. 明細寫進 log 檔（utils/apiLogFile.js）
 * 2. 依「分鐘 × API × 帳號 × IP」累加次數，每 FLUSH_INTERVAL_MS 寫進 api_call_stats，給折線圖與異常列表用
 *
 * 必須掛在所有路由之前；回應結束時 authMiddleware 已經設好 req.user，所以拿得到帳號。
 */

const FLUSH_INTERVAL_MS = 10 * 1000;

/** 網址最多記這麼長，避免有人塞超長網址把 log 檔灌大 */
const MAX_PATH_LENGTH = 512;

/**
 * 管理員看監控頁的請求：仍寫進 log 檔當稽核紀錄（誰在什麼時候看了監控資料），
 * 但不算進統計，避免自動更新把呼叫量灌高。非管理員來打、或出錯的照常統計。
 */
const MONITOR_PREFIX = "/api/admin/monitor";

function isOwnMonitorRequest(lowerPath, req, status) {
  return lowerPath.startsWith(MONITOR_PREFIX) && req.user?.role === "admin" && status < 400;
}

/**
 * 這些 API 沒有登入身分，記下 body 裡「被嘗試的帳號」，事後才查得到是哪個帳號被試、被重設。
 * 只取帳號或信箱，絕不記密碼、驗證碼或其他欄位。
 */
const TARGET_USER_ROUTES = {
  "POST /api/auth/login": (body) => body?.username,
  // 忘記密碼兩步驟都用信箱（寄信那支也接受舊欄位 username）
  "POST /api/auth/forgot-password": (body) => body?.email ?? body?.username,
  "POST /api/auth/reset-password": (body) => body?.email,
  // 管理員解鎖的對象
  "POST /api/auth/accounts/unlock-password-reset": (body) => body?.username,
};

/** route 是 routePattern() 還原的樣板（已轉小寫、去掉結尾斜線），/API/Auth/login/ 也對得到 */
function targetUserOf(req, route) {
  if (!route) return null;
  const pick = TARGET_USER_ROUTES[`${req.method} ${route}`];
  if (!pick) return null;
  const value = pick(req.body);
  return typeof value === "string" && value.trim() ? value.trim().slice(0, 128) : null;
}

/** 沒對到路由時，統計表用這些名稱歸類（實際網址仍會寫進 log 檔） */
function fallbackRoute(status) {
  if (status === 401 || status === 403) return "(驗證失敗)";
  if (status === 404) return "(找不到路由)";
  return "(其他)";
}

let buffer = new Map();

function addToStats({ bucket, method, route, username, role, ip, status, ms }) {
  const key = [bucket, method, route, username, ip].join("\u0000");
  let row = buffer.get(key);
  if (!row) {
    row = { bucket, method, route, username, role, ip, calls: 0, errors: 0, authFails: 0, serverErrors: 0, totalMs: 0 };
    buffer.set(key, row);
  }
  row.calls += 1;
  if (status >= 400) row.errors += 1;
  if (status === 401 || status === 403) row.authFails += 1;
  if (status >= 500) row.serverErrors += 1;
  row.totalMs += ms;
}

async function writeBufferedStats() {
  if (buffer.size === 0) return;
  const rows = [...buffer.values()];
  buffer = new Map();
  try {
    await AdminMonitorModel.upsertCallStats(rows);
  } catch (e) {
    // 統計寫不進去就放掉，明細仍在 log 檔裡
    console.warn(`[api-log] 統計寫入失敗，略過 ${rows.length} 筆：`, e?.message || e);
  }
}

/**
 * 寫入排隊依序執行：關機時要等「定時那次還沒寫完的」寫完，再寫最後一批，不然 process.exit 會把它砍掉。
 * writeBufferedStats 自己 catch 錯誤，所以這條鏈不會斷。
 */
let flushQueue = Promise.resolve();

export function flushApiStats() {
  flushQueue = flushQueue.then(writeBufferedStats);
  return flushQueue;
}

let flushTimer = null;

export function startApiStatsFlusher() {
  if (flushTimer) return;
  flushTimer = setInterval(flushApiStats, FLUSH_INTERVAL_MS);
  flushTimer.unref();
}

/** 關機前呼叫：把還沒寫進資料庫的統計寫完、log 檔關好，避免掉最後幾秒的資料 */
export async function shutdownApiLogger() {
  clearInterval(flushTimer);
  flushTimer = null;
  await flushApiStats();
  await closeApiLog();
}

export function apiLogger(req, res, next) {
  const fullPath = String(req.originalUrl || "").split("?")[0];
  // Express 比對路由不分大小寫（/API/auth/login 一樣會登入），這裡也要不分，否則改大寫就能繞過監控
  const lowerPath = fullPath.toLowerCase();
  // OPTIONS 是瀏覽器跨網域的 CORS 預檢，不是真正的 API 呼叫
  if (!lowerPath.startsWith("/api/") || req.method === "OPTIONS") return next();
  const path = fullPath.length > MAX_PATH_LENGTH ? `${fullPath.slice(0, MAX_PATH_LENGTH)}…（已截斷）` : fullPath;

  const startedAt = new Date();
  const start = process.hrtime.bigint();

  // 記下回給前端的錯誤訊息（controller 自己 catch 後回的 message 也抓得到）
  const originalJson = res.json;
  res.json = function (body) {
    if (res.statusCode >= 400 && typeof body?.message === "string" && !res.locals.apiLogMessage) {
      res.locals.apiLogMessage = body.message;
    }
    return originalJson.call(this, body);
  };

  res.once("close", () => {
    const ms = Math.round(Number(process.hrtime.bigint() - start) / 1e6);
    // 連線在回應完成前就斷了（使用者關頁面、逾時），比照 nginx 記成 499
    const status = res.writableFinished ? res.statusCode : 499;
    const auditOnly = isOwnMonitorRequest(lowerPath, req, status);
    const route = routePattern(req);
    const username = req.user?.username || "";
    const role = req.user?.role || "";
    const ip = req.ip || req.socket?.remoteAddress || "";
    const ts = formatLocal(startedAt);

    const entry = {
      ts,
      method: req.method,
      path,
      route,
      status,
      ms,
      user: username || null,
      role: role || null,
      ip,
    };
    const targetUser = targetUserOf(req, route);
    if (targetUser) entry.targetUser = targetUser;
    if (auditOnly) entry.audit = true;
    if (status >= 400) {
      entry.message = res.locals.apiLogMessage || null;
      // errorHandler 回給前端的是通用訊息，真正的錯誤原因另外記
      if (res.locals.apiLogError) entry.error = res.locals.apiLogError;
    }
    appendApiLog(entry);
    if (auditOnly) return;

    addToStats({
      bucket: ts.slice(0, 16) + ":00",
      method: req.method,
      route: route || fallbackRoute(status),
      username,
      role,
      ip,
      status,
      ms,
    });
  });

  runWithRequest(req, next);
}
