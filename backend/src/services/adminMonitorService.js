import { AdminMonitorModel } from "../models/adminMonitorModel.js";
import { readApiLogs, formatLocal, getLogStorage } from "../utils/apiLogFile.js";
import { WATCHED_APIS, GLOBAL_LIMITS, AI_MODEL_PRICES } from "../config/monitorRules.js";

const MAX_RANGE_DAYS = 92;
const MAX_POINTS = 1500;
/** 異常列表每個對象最多列幾個 IP（其餘只顯示總數） */
const MAX_IPS_SHOWN = 20;
const INTERVALS = [1, 5, 15, 60, 1440];
const TIME_RE = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}

function parseLocal(value) {
  const m = TIME_RE.exec(String(value || ""));
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 解析查詢區間（本地時間 "YYYY-MM-DD HH:mm"），預設最近 24 小時。
 * 結束時間只精確到分鐘，「結束 14:05」要包含 14:05 這一分鐘，否則剛發生的請求會看不到。
 */
function parseRange(query) {
  const parsedTo = query.to ? parseLocal(query.to) : new Date();
  if (!parsedTo) throw badRequest("時間格式錯誤，請使用 YYYY-MM-DD HH:mm");
  const to = query.to ? new Date(parsedTo.getTime() + 60 * 1000) : parsedTo;
  const from = query.from ? parseLocal(query.from) : new Date(to.getTime() - 24 * 3600 * 1000);
  if (!from) throw badRequest("時間格式錯誤，請使用 YYYY-MM-DD HH:mm");
  if (from >= to) throw badRequest("開始時間必須早於結束時間");
  if (to - from > MAX_RANGE_DAYS * 86400 * 1000) throw badRequest(`查詢區間最多 ${MAX_RANGE_DAYS} 天`);
  return { from, to, fromStr: formatLocal(from), toStr: formatLocal(to) };
}

const num = (v) => Number(v) || 0;

/** "2026-11-13 14:07" 落在哪個 interval 分鐘的區段（區段起點，本地時間） */
function bucketStart(date, interval) {
  const d = new Date(date);
  d.setSeconds(0, 0);
  if (interval >= 1440) {
    d.setHours(0, 0);
  } else {
    const minutes = d.getHours() * 60 + d.getMinutes();
    const floored = Math.floor(minutes / interval) * interval;
    d.setHours(Math.floor(floored / 60), floored % 60);
  }
  return d;
}

const label = (d) => formatLocal(d).slice(0, 16);

/** 區段太多時自動放大間隔，避免圖表點數爆量 */
function pickInterval(requested, from, to) {
  const spanMinutes = (to - from) / 60000;
  const candidates = INTERVALS.filter((i) => i >= (INTERVALS.includes(requested) ? requested : 5));
  return candidates.find((i) => spanMinutes / i <= MAX_POINTS) || 1440;
}

function priceFor(model) {
  const key = Object.keys(AI_MODEL_PRICES)
    .sort((a, b) => b.length - a.length)
    .find((k) => String(model || "").startsWith(k));
  return key ? AI_MODEL_PRICES[key] : null;
}

/** 估算費用（美元）；有任何一筆的模型查不到單價，就標記 partial */
function estimateCost(model, promptTokens, cachedTokens, completionTokens) {
  const price = priceFor(model);
  if (!price) return null;
  const uncached = Math.max(0, promptTokens - cachedTokens);
  return (
    (uncached * price.input + cachedTokens * (price.cachedInput ?? price.input) + completionTokens * price.output) /
    1_000_000
  );
}

/** 把「分組 × 模型」的資料合併成「分組」，順便算費用 */
function mergeByKey(rows) {
  const map = new Map();
  for (const r of rows) {
    const k = r.k ?? "";
    const acc = map.get(k) || {
      key: k,
      calls: 0,
      failed: 0,
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cost: 0,
      costPartial: false,
    };
    const prompt = num(r.promptTokens);
    const cached = num(r.cachedTokens);
    const completion = num(r.completionTokens);
    acc.calls += num(r.calls);
    acc.failed += num(r.failed);
    acc.promptTokens += prompt;
    acc.cachedTokens += cached;
    acc.completionTokens += completion;
    acc.totalTokens += num(r.totalTokens);
    const cost = estimateCost(r.model, prompt, cached, completion);
    if (cost == null) {
      if (prompt + completion > 0) acc.costPartial = true;
    } else {
      acc.cost += cost;
    }
    map.set(k, acc);
  }
  return [...map.values()];
}

export const AdminMonitorService = {
  getRules() {
    return { watched: WATCHED_APIS, global: GLOBAL_LIMITS, prices: AI_MODEL_PRICES };
  },

  /**
   * 門檻設定加上每條規則最後一次被呼叫的時間。
   * 某條規則一直「從未出現」，通常代表路由改名了、規則的 route 要跟著改。
   */
  async getRulesWithLastSeen() {
    const keys = WATCHED_APIS.map((r) => `${r.method} ${r.route}`);
    const rows = await AdminMonitorModel.getRoutesLastSeen(keys);
    const lastSeen = new Map(rows.map((r) => [`${r.method} ${r.route}`, r.lastSeen]));
    return {
      ...this.getRules(),
      watched: WATCHED_APIS.map((r) => ({ ...r, lastSeen: lastSeen.get(`${r.method} ${r.route}`) || null })),
    };
  },

  async getOverview(query) {
    const { fromStr, toStr } = parseRange(query);
    const [totals, routes, storage] = await Promise.all([
      AdminMonitorModel.getCallTotals(fromStr, toStr),
      AdminMonitorModel.getRouteSummary(fromStr, toStr),
      getLogStorage(),
    ]);
    const watched = new Map(WATCHED_APIS.map((r) => [`${r.method} ${r.route}`, r]));
    return {
      from: fromStr,
      to: toStr,
      totals: {
        calls: num(totals.calls),
        errors: num(totals.errors),
        serverErrors: num(totals.serverErrors),
        actors: num(totals.actors),
      },
      // log 永久保留，要看得到硬碟還剩多少
      storage: {
        freeBytes: storage.freeBytes,
        totalBytes: storage.totalBytes,
        logBytes: storage.logBytes,
        logFiles: storage.logFiles,
        droppedSinceStart: storage.droppedSinceStart,
        writeErrorsSinceStart: storage.writeErrorsSinceStart,
      },
      routes: routes.map((r) => ({
        method: r.method,
        route: r.route,
        label: watched.get(`${r.method} ${r.route}`)?.label || null,
        calls: num(r.calls),
        errors: num(r.errors),
        serverErrors: num(r.serverErrors),
        avgMs: num(r.avgMs),
      })),
    };
  },

  /** 折線圖：每個區段的呼叫數與錯誤數，沒有資料的區段補 0 */
  async getTimeline(query) {
    const { from, to, fromStr, toStr } = parseRange(query);
    const interval = pickInterval(Number(query.interval), from, to);

    let method = null;
    let route = null;
    if (query.api) {
      const space = String(query.api).indexOf(" ");
      if (space < 0) throw badRequest("api 參數格式錯誤");
      method = query.api.slice(0, space);
      route = query.api.slice(space + 1);
    }

    const rows = await AdminMonitorModel.getMinuteSeries(fromStr, toStr, method, route);
    const sums = new Map();
    for (const r of rows) {
      const key = label(bucketStart(parseLocal(r.t), interval));
      const acc = sums.get(key) || { calls: 0, errors: 0 };
      acc.calls += num(r.calls);
      acc.errors += num(r.errors);
      sums.set(key, acc);
    }

    const points = [];
    for (let d = bucketStart(from, interval); d < to; ) {
      const key = label(d);
      const v = sums.get(key) || { calls: 0, errors: 0 };
      points.push({ t: key, calls: v.calls, errors: v.errors });
      d = new Date(d);
      if (interval >= 1440) d.setDate(d.getDate() + 1);
      else d.setMinutes(d.getMinutes() + interval);
    }
    return { from: fromStr, to: toStr, interval, points };
  },

  /** 異常列表：超過重點 API 門檻或通用門檻的帳號 / IP */
  async getAnomalies(query) {
    const { fromStr, toStr } = parseRange(query);
    const rules = new Map(WATCHED_APIS.map((r) => [`${r.method} ${r.route}`, r]));
    const minThreshold = Math.min(...WATCHED_APIS.map((r) => r.perMinute));

    const successKeys = WATCHED_APIS.filter((r) => r.alertOnSuccess).map((r) => `${r.method} ${r.route}`);

    const [watchedRows, globalRows, successRows] = await Promise.all([
      AdminMonitorModel.getWatchedMinuteCounts(fromStr, toStr, [...rules.keys()], minThreshold),
      AdminMonitorModel.getGlobalViolations(fromStr, toStr, GLOBAL_LIMITS),
      AdminMonitorModel.getSuccessMinuteCounts(fromStr, toStr, successKeys),
    ]);

    // actor → 規則名稱 → { 種類, 超標分鐘數, 峰值, 總次數, 門檻, 最近一次 }
    // kind：rate = 每分鐘超過門檻；event = 只要發生就列出（例如以驗證碼重設密碼成功）
    const hits = new Map();
    const hit = (actor, name, threshold, value, t, kind = "rate") => {
      if (!hits.has(actor)) hits.set(actor, new Map());
      const byRule = hits.get(actor);
      const h = byRule.get(name) || { rule: name, kind, threshold, minutes: 0, peak: 0, total: 0, lastAt: null };
      h.minutes += 1;
      h.peak = Math.max(h.peak, value);
      h.total += value;
      if (!h.lastAt || t > h.lastAt) h.lastAt = t;
      byRule.set(name, h);
    };

    for (const r of successRows) {
      const rule = rules.get(`${r.method} ${r.route}`);
      if (rule) hit(r.actor, `${rule.label}（成功）`, 0, num(r.successes), r.t, "event");
    }

    for (const r of watchedRows) {
      const rule = rules.get(`${r.method} ${r.route}`);
      const calls = num(r.calls);
      if (rule && calls > rule.perMinute) hit(r.actor, rule.label, rule.perMinute, calls, r.t);
    }
    for (const r of globalRows) {
      if (num(r.calls) > GLOBAL_LIMITS.callsPerMinute) {
        hit(r.actor, "全部 API 呼叫量", GLOBAL_LIMITS.callsPerMinute, num(r.calls), r.t);
      }
      if (num(r.authFails) > GLOBAL_LIMITS.authFailsPerMinute) {
        hit(r.actor, "驗證失敗（401 / 403）", GLOBAL_LIMITS.authFailsPerMinute, num(r.authFails), r.t);
      }
      if (num(r.serverErrors) > GLOBAL_LIMITS.serverErrorsPerMinute) {
        hit(r.actor, "伺服器錯誤（5xx）", GLOBAL_LIMITS.serverErrorsPerMinute, num(r.serverErrors), r.t);
      }
    }

    const actors = [...hits.keys()];
    const { summary, routes, ips } = await AdminMonitorModel.getActorSummaries(fromStr, toStr, actors);

    const topRoutes = new Map();
    for (const r of routes) {
      const list = topRoutes.get(r.actor) || [];
      if (list.length < 3) list.push({ method: r.method, route: r.route, calls: num(r.calls) });
      topRoutes.set(r.actor, list);
    }

    // 每個對象最近用過的 IP（最多 MAX_IPS_SHOWN 個）與總數；ips 已依最後使用時間排好
    const ipsByActor = new Map();
    for (const r of ips) {
      const acc = ipsByActor.get(r.actor) || { list: [], count: 0 };
      if (acc.list.length < MAX_IPS_SHOWN) acc.list.push(r.ip);
      acc.count += 1;
      ipsByActor.set(r.actor, acc);
    }

    const items = summary.map((s) => {
      const isIp = s.actor.startsWith("ip:");
      return {
        actor: s.actor,
        username: isIp ? null : s.actor,
        role: s.role || null,
        ips: ipsByActor.get(s.actor)?.list || [],
        ipCount: ipsByActor.get(s.actor)?.count || 0,
        calls: num(s.calls),
        errors: num(s.errors),
        peakPerMinute: num(s.peakPerMinute),
        lastSeen: s.lastSeen,
        violations: [...hits.get(s.actor).values()].sort((a, b) => b.minutes - a.minutes),
        topRoutes: topRoutes.get(s.actor) || [],
      };
    });
    items.sort((a, b) => b.violations.length - a.violations.length || b.calls - a.calls);
    return { from: fromStr, to: toStr, items };
  },

  /** 從 log 檔讀某一天的錯誤（status >= 400，或只看 5xx） */
  async getErrors(query) {
    const date = query.date || formatLocal(new Date()).slice(0, 10);
    if (!DATE_RE.test(date)) throw badRequest("日期格式錯誤，請使用 YYYY-MM-DD");
    const min = query.level === "5xx" ? 500 : 400;
    const limit = Math.min(Number(query.limit) || 300, 2000);
    const { entries, matched } = await readApiLogs(date, (e) => e.status >= min, limit);
    return { date, matched, entries };
  },

  /** 從 log 檔讀某個帳號（或 ip:x.x.x.x）某一天的請求明細 */
  async getActorLogs(query) {
    const actor = String(query.actor || "");
    if (!actor) throw badRequest("請指定帳號或 IP");
    const date = query.date || formatLocal(new Date()).slice(0, 10);
    if (!DATE_RE.test(date)) throw badRequest("日期格式錯誤，請使用 YYYY-MM-DD");
    const limit = Math.min(Number(query.limit) || 500, 2000);
    const filter = actor.startsWith("ip:")
      ? ((ip) => (e) => !e.user && e.ip === ip)(actor.slice(3))
      : (e) => e.user === actor;
    const { entries, matched } = await readApiLogs(date, filter, limit);
    return { actor, date, matched, entries };
  },

  /** AI token 用量：總計、每日、各功能、各使用者、最近的呼叫 */
  async getAiUsage(query) {
    const { from, to, fromStr, toStr } = parseRange(query);
    const [dayRows, featureRows, userRows, recent] = await Promise.all([
      AdminMonitorModel.getAiUsageGrouped(fromStr, toStr, "day"),
      AdminMonitorModel.getAiUsageGrouped(fromStr, toStr, "feature"),
      AdminMonitorModel.getAiUsageGrouped(fromStr, toStr, "user"),
      AdminMonitorModel.getRecentAiCalls(fromStr, toStr, 100),
    ]);

    const byDay = new Map(mergeByKey(dayRows).map((d) => [d.key, d]));
    const daily = [];
    for (let d = bucketStart(from, 1440); d < to; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1)) {
      const key = label(d).slice(0, 10);
      const v = byDay.get(key);
      daily.push({
        date: key,
        calls: v?.calls || 0,
        promptTokens: v?.promptTokens || 0,
        completionTokens: v?.completionTokens || 0,
        totalTokens: v?.totalTokens || 0,
        cost: v?.cost || 0,
      });
    }

    const totals = mergeByKey(dayRows.map((r) => ({ ...r, k: "all" })))[0] || {
      calls: 0,
      failed: 0,
      promptTokens: 0,
      cachedTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      cost: 0,
      costPartial: false,
    };
    const byTokens = (a, b) => b.totalTokens - a.totalTokens;

    return {
      from: fromStr,
      to: toStr,
      totals,
      daily,
      byFeature: mergeByKey(featureRows).sort(byTokens),
      byUser: mergeByKey(userRows).sort(byTokens).slice(0, 50),
      recent: recent.map((r) => ({
        ...r,
        success: Boolean(r.success),
        cost: estimateCost(r.model, r.promptTokens, r.cachedTokens, r.completionTokens),
      })),
    };
  },
};
