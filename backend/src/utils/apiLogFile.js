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
  stream.on("error", (e) => console.warn("[api-log] 寫入失敗：", e?.message || e));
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

/** entry.ts 必須是本地時間字串 "YYYY-MM-DD HH:mm:ss"，前 10 碼決定寫進哪一天的檔案 */
export function appendApiLog(entry) {
  try {
    if (current.stream && current.stream.writableLength > MAX_PENDING_BYTES) {
      droppedPending += 1;
      droppedTotal += 1;
      return;
    }
    const date = entry.ts.slice(0, 10);
    if (droppedPending > 0) {
      writeLine(JSON.stringify({ ts: entry.ts, type: "dropped", count: droppedPending }) + "\n", date);
      console.warn(`[api-log] 寫入塞車，丟棄了 ${droppedPending} 筆紀錄`);
      droppedPending = 0;
    }
    writeLine(JSON.stringify(entry) + "\n", date);
  } catch (e) {
    console.warn("[api-log] 寫入失敗：", e?.message || e);
  }
}

/** 關機前呼叫：等緩衝區寫完再關檔 */
export function closeApiLog() {
  const stream = current.stream;
  current = { date: null, index: 0, bytes: 0, stream: null };
  if (!stream) return Promise.resolve();
  return new Promise((resolve) => stream.end(resolve));
}

/** log 目錄所在磁碟的剩餘空間、log 檔總大小，以及這次啟動以來因寫入塞車丟棄的筆數 */
export async function getLogStorage() {
  const dir = logDir();
  const result = { dir, freeBytes: null, totalBytes: null, logBytes: 0, logFiles: 0, droppedSinceStart: droppedTotal };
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
