import express from "express";
import cors from "cors";
import dotenv from "dotenv";

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import authRoutes from "./src/routes/authRoutes.js";
import courseRoutes from "./src/routes/courseRoutes.js";
import announcementRoutes from "./src/routes/announcementRoutes.js";
import discussionRoutes from "./src/routes/discussionRoutes.js";
import notificationRoutes from "./src/routes/notificationRoutes.js";
import homeworkRoutes from "./src/routes/homeworkRoutes.js";
import homeworkAiRoutes from "./src/routes/homeworkAiRoutes.js";
import adminMonitorRoutes from "./src/routes/adminMonitorRoutes.js";
import { authMiddleware } from "./src/middlewares/authMiddleware.js";
import { errorHandler } from "./src/middlewares/errorHandler.js";
import { apiLogger, startApiStatsFlusher, shutdownApiLogger } from "./src/middlewares/apiLogger.js";
import { ensureSchema } from "./src/utils/ensureSchema.js";
import { startHomeworkDeadlineNotifier } from "./src/services/homeworkDeadlineService.js";

dotenv.config();

const app = express();

// 在反向代理（IIS、nginx）後面時要設定，req.ip 才會是使用者的 IP 而不是代理的。
// 不接受 true：那會相信任何人自帶的 X-Forwarded-For，攻擊者就能偽造 IP 繞過監控門檻。
if (process.env.TRUST_PROXY) {
  const value = process.env.TRUST_PROXY.trim();
  if (value === "true") {
    console.warn("[trust proxy] TRUST_PROXY=true 會讓 IP 可被偽造，已忽略；請改填代理層數（例如 1）或代理的 IP");
  } else {
    app.set("trust proxy", /^\d+$/.test(value) ? Number(value) : value);
  }
}

// API 監控：要在所有路由之前
app.use(apiLogger);
app.use(cors());
app.use(express.json());

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const uploadsRoot = path.join(__dirname, "uploads");

if (!fs.existsSync(uploadsRoot)) {
  fs.mkdirSync(uploadsRoot, { recursive: true });
}
app.use("/uploads", express.static(uploadsRoot));

app.use("/api/auth", authRoutes);

app.use("/api/courses", authMiddleware, courseRoutes);
app.use("/api/announcements", authMiddleware, announcementRoutes);
app.use("/api/discussions", authMiddleware, discussionRoutes);
app.use("/api/notifications", authMiddleware, notificationRoutes);
app.use("/api/admin", authMiddleware, adminMonitorRoutes);
app.use("/api", authMiddleware, homeworkRoutes);
app.use("/api", authMiddleware, homeworkAiRoutes);

app.use(errorHandler);

const port = process.env.PORT || 5000;
ensureSchema()
  .catch((e) => console.warn("[ensureSchema] 初始化檢查發生例外：", e?.message || e))
  .finally(() => {
    app.listen(port, () => {
      console.log(`Server running at http://127.0.0.1:${port}`);
      startHomeworkDeadlineNotifier();
      startApiStatsFlusher();
    });
  });

// 關機（Ctrl+C、服務停止、node --watch 重啟）前，先把 API 監控還沒寫完的統計與 log 寫完
let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    setTimeout(() => process.exit(0), 5000).unref(); // 資料庫卡住時最多等 5 秒
    shutdownApiLogger()
      .catch((e) => console.warn("[shutdown] API 監控收尾失敗：", e?.message || e))
      .finally(() => process.exit(0));
  });
}
