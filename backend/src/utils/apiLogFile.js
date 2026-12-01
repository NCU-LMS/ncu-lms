import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

/**
 * API 請求明細寫成 JSON Lines（一行一筆），依日期分檔，單檔超過上限再切下一個，永久保留不自動刪除：
 *   api-2026-11-13.log、api-2026-11-13.1.log、api-2026-11-13.2.log …
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIR = path.join(__dirname, "../../logs/api");

// 用函式讀環境變數：ESM 的 import 會比 server.js 的 dotenv.config() 先執行
const logDir = () => path.resolve(process.env.API_LOG_DIR || DEFAULT_DIR);
const maxBytes = () => (Number(process.env.API_LOG_MAX_MB) || 20) * 1024 * 1024;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

let current = { date: null, index: 0, bytes: 0, stream: null };

const pad = (n) => String(n).padStart(2, "0");

/** 本地時間字串 "YYYY-MM-DD HH:mm:ss"（log 檔與統計表都用本地時間，跟伺服器時區一致） */
export function formatLocal(date) {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function fileName(date, index) {
  return index === 0 ? `api-${date}.log` : `api-${date}.${index}.log`;
}

/** 某一天的所有分檔，依切檔順序排列 */
function filesForDate(date) {
  if (!DATE_RE.test(date) || !fs.existsSync(logDir())) return [];
  const re = new RegExp(`^api-${date}(?:\\.(\\d+))?\\.log$`);
  return fs
    .readdirSync(logDir())
    .map((name) => {
      const m = re.exec(name);
      return m ? { name, index: Number(m[1] || 0) } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.index - b.index);
}

function open(date, index, bytes) {
  current.stream?.end();
  const stream = fs.createWriteStream(path.join(logDir(), fileName(date, index)), { flags: "a" });
  // 出錯後 stream 會被關掉，之後寫進去的都會無聲消失；清掉它，等一下重新開檔
  stream.on("error", (e) => {
    if (current.stream === stream) {
      current = { date: null, index: 0, bytes: 0, stream: null };
      markWriteFailed(e);
    }
  });
  current = { date, index, bytes, stream };
}

/** 換日或重啟後，接續當天最後一個分檔 */
function openForDate(date) {
  fs.mkdirSync(logDir(), { recursive: true });
  const last = filesForDate(date).at(-1);
  if (!last) return open(date, 0, 0);
  const size = fs.statSync(path.join(logDir(), last.name)).size;
  if (size >= maxBytes()) return open(date, last.index + 1, 0);
  open(date, last.index, size);
}

/**
 * 硬碟寫入跟不上時（例如被大量請求灌），還沒寫出去的資料會堆在記憶體裡。
 * 超過這個量就先丟掉新的紀錄並計數，等寫入追上後補一行 dropped 紀錄，避免把記憶體吃光。
 */
const MAX_PENDING_BYTES = 8 * 1024 * 1024;

let droppedPending = 0; // 還沒補記到檔案裡的丟棄筆數
let droppedTotal = 0; // 這次啟動以來總共丟棄的筆數

/**
 * 寫入出錯（硬碟滿、沒有權限、檔案被防毒軟體鎖住）後，先暫停一段時間再重新開檔，
 * 期間的紀錄算進丟棄數；不暫停的話，每個請求都會重試開檔、印一次警告。
 */
const RETRY_AFTER_ERROR_MS = 5 * 1000;
let retryAt = 0;
let writeErrorsTotal = 0; // 這次啟動以來寫入出錯的次數

function markWriteFailed(e) {
  writeErrorsTotal += 1;
  retryAt = Date.now() + RETRY_AFTER_ERROR_MS;
  console.warn(`[api-log] 寫入失敗，${RETRY_AFTER_ERROR_MS / 1000} 秒後重試：`, e?.message || e);
}

function drop() {
  droppedPending += 1;
  droppedTotal += 1;
}

function writeLine(line, date) {
  const bytes = Buffer.byteLength(line);
  if (current.date !== date) {
    openForDate(date);
  } else if (current.bytes > 0 && current.bytes + bytes > maxBytes()) {
    open(date, current.index + 1, 0);
  }
  current.stream.write(line);
  current.bytes += bytes;
}

/**
 * 依「寫入當下」的日期決定檔案，而不是 entry.ts（請求開始時間）：
 * 午夜前開始、午夜後才結束的長請求若照 ts 寫回前一天，會讓檔案在兩天之間來回開關。
 * 所以這種請求會出現在隔天的檔案開頭，ts 仍是原本的開始時間。
 */
export function appendApiLog(entry) {
  if (Date.now() < retryAt || (current.stream && current.stream.writableLength > MAX_PENDING_BYTES)) {
    drop();
    return;
  }
  try {
    const date = formatLocal(new Date()).slice(0, 10);
    if (droppedPending > 0) {
      writeLine(JSON.stringify({ ts: entry.ts, type: "dropped", count: droppedPending }) + "\n", date);
      console.warn(`[api-log] 寫入已恢復，期間丟棄了 ${droppedPending} 筆紀錄`);
      droppedPending = 0;
    }
    writeLine(JSON.stringify(entry) + "\n", date);
  } catch (e) {
    // 建目錄、開檔失敗（同步拋出的錯誤）
    drop();
    markWriteFailed(e);
  }
}

/** 關機前呼叫：等緩衝區寫完再關檔 */
export function closeApiLog() {
  const stream = current.stream;
  current = { date: null, index: 0, bytes: 0, stream: null };
  if (!stream) return Promise.resolve();
  return new Promise((resolve) => stream.end(resolve));
}

/** log 目錄所在磁碟的剩餘空間、log 檔總大小，以及這次啟動以來寫入出錯次數與丟棄的筆數 */
export async function getLogStorage() {
  const dir = logDir();
  const result = {
    dir,
    freeBytes: null,
    totalBytes: null,
    logBytes: 0,
    logFiles: 0,
    droppedSinceStart: droppedTotal,
    writeErrorsSinceStart: writeErrorsTotal,
  };
  if (!fs.existsSync(dir)) return result;
  try {
    const s = await fs.promises.statfs(dir);
    result.freeBytes = s.bavail * s.bsize;
    result.totalBytes = s.blocks * s.bsize;
  } catch {
    // 有些檔案系統不支援 statfs，就不顯示剩餘空間
  }
  for (const name of await fs.promises.readdir(dir)) {
    if (!name.endsWith(".log")) continue;
    const stat = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (!stat) continue;
    result.logBytes += stat.size;
    result.logFiles += 1;
  }
  return result;
}

/**
 * 讀出某一天符合條件的紀錄，只保留最後 limit 筆，回傳時新的在前。
 * @param {string} date YYYY-MM-DD
 * @param {(entry: object) => boolean} filter
 */
export async function readApiLogs(date, filter = () => true, limit = 500) {
  if (!DATE_RE.test(date)) return { entries: [], matched: 0 };
  const kept = [];
  let matched = 0;

  for (const { name } of filesForDate(date)) {
    const input = fs.createReadStream(path.join(logDir(), name), { encoding: "utf8" });
    const rl = readline.createInterface({ input, crlfDelay: Infinity });
    for await (const line of rl) {
      if (!line) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue; // 寫到一半被中斷的行
      }
      if (!filter(entry)) continue;
      matched += 1;
      kept.push(entry);
      if (kept.length > limit) kept.shift();
    }
  }
  return { entries: kept.reverse(), matched };
}
