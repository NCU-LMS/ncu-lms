import { pool } from "../config/db.js";

/** 異常判斷的對象：有登入以帳號計，沒登入以 IP 計（加上 ip: 前綴避免跟帳號撞名） */
const ACTOR = "IF(username = '', CONCAT('ip:', ip), username)";

const UPSERT_CHUNK = 500;

/**
 * 只撈指定對象的資料列，讓資料庫先過濾再分組（不用先把期間內所有人都算一遍）。
 * 帳號走 username 索引；IP 對象是「沒登入（username = ''）且 IP 相符」。
 */
function actorFilter(actors) {
  const usernames = actors.filter((a) => !a.startsWith("ip:"));
  const ips = actors.filter((a) => a.startsWith("ip:")).map((a) => a.slice(3));
  const parts = [];
  const params = [];
  if (usernames.length) {
    parts.push("username IN (?)");
    params.push(usernames);
  }
  if (ips.length) {
    parts.push("(username = '' AND ip IN (?))");
    params.push(ips);
  }
  return { sql: `(${parts.join(" OR ")})`, params };
}

const AI_GROUPS = {
  day: "DATE_FORMAT(created_at, '%Y-%m-%d')",
  feature: "feature",
  user: "IF(username = '', '（未登入）', username)",
};

export const AdminMonitorModel = {
  /** apiLogger 每 10 秒把累加好的次數寫進來；同一分鐘同一組合已存在就加上去 */
  async upsertCallStats(rows) {
    for (let i = 0; i < rows.length; i += UPSERT_CHUNK) {
      const values = rows.slice(i, i + UPSERT_CHUNK).map((r) => [
        r.bucket,
        r.method,
        String(r.route).slice(0, 191),
        String(r.username).slice(0, 128),
        String(r.role).slice(0, 20),
        String(r.ip).slice(0, 64),
        r.calls,
        r.errors,
        r.authFails,
        r.serverErrors,
        r.totalMs,
      ]);
      await pool.query(
        `INSERT INTO api_call_stats
           (bucket, method, route, username, role, ip, call_count, error_count, auth_fail_count, server_error_count, total_ms)
         VALUES ?
         ON DUPLICATE KEY UPDATE
           role = VALUES(role),
           call_count = call_count + VALUES(call_count),
           error_count = error_count + VALUES(error_count),
           auth_fail_count = auth_fail_count + VALUES(auth_fail_count),
           server_error_count = server_error_count + VALUES(server_error_count),
           total_ms = total_ms + VALUES(total_ms)`,
        [values],
      );
    }
  },

  async insertAiUsage(row) {
    await pool.execute(
      `INSERT INTO ai_usage_logs
         (created_at, model, feature, route, username, role, prompt_tokens, cached_tokens, completion_tokens,
          total_tokens, duration_ms, success, error_message)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.createdAt,
        String(row.model).slice(0, 100),
        String(row.feature).slice(0, 100),
        String(row.route).slice(0, 191),
        String(row.username).slice(0, 128),
        String(row.role).slice(0, 20),
        row.promptTokens,
        row.cachedTokens,
        row.completionTokens,
        row.totalTokens,
        row.durationMs,
        row.success ? 1 : 0,
        row.errorMessage,
      ],
    );
  },

  // ---------- API 呼叫統計 ----------

  async getCallTotals(from, to) {
    const [rows] = await pool.execute(
      `SELECT COALESCE(SUM(call_count), 0) AS calls,
              COALESCE(SUM(error_count), 0) AS errors,
              COALESCE(SUM(server_error_count), 0) AS serverErrors,
              COUNT(DISTINCT ${ACTOR}) AS actors
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ?`,
      [from, to],
    );
    return rows[0];
  },

  /** 每分鐘的呼叫數與錯誤數；route 為 null 時是全部 API */
  async getMinuteSeries(from, to, method = null, route = null) {
    const params = [from, to];
    let filter = "";
    if (method && route) {
      filter = "AND method = ? AND route = ?";
      params.push(method, route);
    }
    const [rows] = await pool.execute(
      `SELECT DATE_FORMAT(bucket, '%Y-%m-%d %H:%i') AS t,
              SUM(call_count) AS calls,
              SUM(error_count) AS errors
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ? ${filter}
        GROUP BY bucket
        ORDER BY bucket`,
      params,
    );
    return rows;
  },

  /** 各 API 的呼叫量 */
  async getRouteSummary(from, to, limit = 200) {
    const [rows] = await pool.query(
      `SELECT method, route,
              SUM(call_count) AS calls,
              SUM(error_count) AS errors,
              SUM(server_error_count) AS serverErrors,
              ROUND(SUM(total_ms) / NULLIF(SUM(call_count), 0)) AS avgMs
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ?
        GROUP BY method, route
        ORDER BY calls DESC
        LIMIT ?`,
      [from, to, limit],
    );
    return rows;
  },

  /** 重點 API 每個對象每分鐘的次數，只回傳超過 minCount 的 */
  async getWatchedMinuteCounts(from, to, keys, minCount) {
    if (!keys.length) return [];
    const [rows] = await pool.query(
      `SELECT method, route, ${ACTOR} AS actor,
              DATE_FORMAT(bucket, '%Y-%m-%d %H:%i') AS t,
              SUM(call_count) AS calls
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ? AND CONCAT(method, ' ', route) IN (?)
        GROUP BY method, route, actor, bucket
       HAVING calls > ?`,
      [from, to, keys, minCount],
    );
    return rows;
  },

  /** 指定 API 每個對象每分鐘「成功」（status < 400）的次數，只回傳有成功的 */
  async getSuccessMinuteCounts(from, to, keys) {
    if (!keys.length) return [];
    const [rows] = await pool.query(
      `SELECT method, route, ${ACTOR} AS actor,
              DATE_FORMAT(bucket, '%Y-%m-%d %H:%i') AS t,
              SUM(call_count - error_count) AS successes
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ? AND CONCAT(method, ' ', route) IN (?)
        GROUP BY method, route, actor, bucket
       HAVING successes > 0`,
      [from, to, keys],
    );
    return rows;
  },

  /** 各 API 最後一次被呼叫的時間（不限期間），用來檢查監控規則的路由有沒有寫錯 */
  async getRoutesLastSeen(keys) {
    if (!keys.length) return [];
    const [rows] = await pool.query(
      `SELECT method, route, DATE_FORMAT(MAX(bucket), '%Y-%m-%d %H:%i') AS lastSeen
         FROM api_call_stats
        WHERE CONCAT(method, ' ', route) IN (?)
        GROUP BY method, route`,
      [keys],
    );
    return rows;
  },

  /** 不分 API，每個對象每分鐘超過通用門檻的紀錄 */
  async getGlobalViolations(from, to, limits) {
    const [rows] = await pool.query(
      `SELECT ${ACTOR} AS actor,
              DATE_FORMAT(bucket, '%Y-%m-%d %H:%i') AS t,
              SUM(call_count) AS calls,
              SUM(auth_fail_count) AS authFails,
              SUM(server_error_count) AS serverErrors
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ?
        GROUP BY actor, bucket
       HAVING calls > ? OR authFails > ? OR serverErrors > ?`,
      [from, to, limits.callsPerMinute, limits.authFailsPerMinute, limits.serverErrorsPerMinute],
    );
    return rows;
  },

  /** 指定對象在期間內的總量、每分鐘峰值與最常呼叫的 API */
  async getActorSummaries(from, to, actors) {
    if (!actors.length) return { summary: [], routes: [], ips: [] };
    const filter = actorFilter(actors);
    const [summary] = await pool.query(
      `SELECT actor,
              MAX(role) AS role,
              SUM(calls) AS calls,
              SUM(errors) AS errors,
              MAX(calls) AS peakPerMinute,
              MAX(t) AS lastSeen
         FROM (
           SELECT ${ACTOR} AS actor,
                  bucket,
                  DATE_FORMAT(bucket, '%Y-%m-%d %H:%i') AS t,
                  MAX(role) AS role,
                  SUM(call_count) AS calls,
                  SUM(error_count) AS errors
             FROM api_call_stats
            WHERE bucket >= ? AND bucket < ? AND ${filter.sql}
            GROUP BY actor, bucket
         ) per_minute
        GROUP BY actor`,
      [from, to, ...filter.params],
    );
    const [routes] = await pool.query(
      `SELECT ${ACTOR} AS actor, method, route, SUM(call_count) AS calls
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ? AND ${filter.sql}
        GROUP BY actor, method, route
        ORDER BY calls DESC`,
      [from, to, ...filter.params],
    );
    // 每個對象用過的 IP，最近用的在前。不用 GROUP_CONCAT：預設超過 1024 字元會被截斷，IP 會被切一半
    const [ips] = await pool.query(
      `SELECT ${ACTOR} AS actor, ip, MAX(bucket) AS lastUsed
         FROM api_call_stats
        WHERE bucket >= ? AND bucket < ? AND ${filter.sql}
        GROUP BY actor, ip
        ORDER BY lastUsed DESC`,
      [from, to, ...filter.params],
    );
    return { summary, routes, ips };
  },

  // ---------- AI token 用量 ----------

  async getAiUsageGrouped(from, to, dimension) {
    const key = AI_GROUPS[dimension];
    if (!key) throw new Error(`未知的分組：${dimension}`);
    const [rows] = await pool.execute(
      `SELECT ${key} AS k, model,
              COUNT(*) AS calls,
              SUM(success = 0) AS failed,
              SUM(prompt_tokens) AS promptTokens,
              SUM(cached_tokens) AS cachedTokens,
              SUM(completion_tokens) AS completionTokens,
              SUM(total_tokens) AS totalTokens
         FROM ai_usage_logs
        WHERE created_at >= ? AND created_at < ?
        GROUP BY k, model`,
      [from, to],
    );
    return rows;
  },

  async getRecentAiCalls(from, to, limit = 100) {
    const [rows] = await pool.query(
      `SELECT DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS ts, model, feature, route, username, role,
              prompt_tokens AS promptTokens, cached_tokens AS cachedTokens,
              completion_tokens AS completionTokens, total_tokens AS totalTokens,
              duration_ms AS durationMs, success, error_message AS errorMessage
         FROM ai_usage_logs
        WHERE created_at >= ? AND created_at < ?
        ORDER BY id DESC
        LIMIT ?`,
      [from, to, limit],
    );
    return rows;
  },
};
