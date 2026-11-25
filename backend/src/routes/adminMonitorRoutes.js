import express from "express";
import { requireRole } from "../middlewares/requireRole.js";
import { AdminMonitorController } from "../controllers/adminMonitorController.js";

// 掛在 /api/admin（server.js 已先經過 authMiddleware）
const router = express.Router();

router.use("/monitor", requireRole("admin"));

router.get("/monitor/rules", AdminMonitorController.getRules);
router.get("/monitor/overview", AdminMonitorController.getOverview);
router.get("/monitor/timeline", AdminMonitorController.getTimeline);
router.get("/monitor/anomalies", AdminMonitorController.getAnomalies);
router.get("/monitor/errors", AdminMonitorController.getErrors);
router.get("/monitor/actor-logs", AdminMonitorController.getActorLogs);
router.get("/monitor/ai-usage", AdminMonitorController.getAiUsage);

export default router;
