import { appendApiLog, formatLocal } from "../utils/apiLogFile.js";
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

/** 管理員看監控頁本身的請求不記，避免自動更新灌爆紀錄；非管理員來打、或出錯的仍然要記 */
const MONITOR_PREFIX = "/api/admin/monitor";

function isOwnMonitorRequest(path, req, status) {
  return path.startsWith(MONITOR_PREFIX) && req.user?.role === "admin" && status < 400;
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

export async function flushApiStats() {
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

let flushTimer = null;

export function startApiStatsFlusher() {
  if (flushTimer) return;
  flushTimer = setInterval(flushApiStats, FLUSH_INTERVAL_MS);
  flushTimer.unref();
}

export function apiLogger(req, res, next) {
  const path = String(req.originalUrl || "").split("?")[0];
  // OPTIONS 是瀏覽器跨網域的 CORS 預檢，不是真正的 API 呼叫
  if (!path.startsWith("/api/") || req.method === "OPTIONS") return next();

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
    if (isOwnMonitorRequest(path, req, status)) return;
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
    if (status >= 400) {
      entry.message = res.locals.apiLogMessage || null;
      // errorHandler 回給前端的是通用訊息，真正的錯誤原因另外記
      if (res.locals.apiLogError) entry.error = res.locals.apiLogError;
    }
    appendApiLog(entry);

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
