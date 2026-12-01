import { AdminMonitorService } from "../services/adminMonitorService.js";

/** 參數錯誤（status 400）由 errorHandler 原樣回傳訊息，其他錯誤回通用訊息 */
const handle = (fn) => async (req, res, next) => {
  try {
    res.json(await fn(req.query));
  } catch (err) {
    next(err);
  }
};

export const AdminMonitorController = {
  getRules: handle(() => AdminMonitorService.getRulesWithLastSeen()),
  getOverview: handle((q) => AdminMonitorService.getOverview(q)),
  getTimeline: handle((q) => AdminMonitorService.getTimeline(q)),
  getAnomalies: handle((q) => AdminMonitorService.getAnomalies(q)),
  getErrors: handle((q) => AdminMonitorService.getErrors(q)),
  getActorLogs: handle((q) => AdminMonitorService.getActorLogs(q)),
  getAiUsage: handle((q) => AdminMonitorService.getAiUsage(q)),
};
