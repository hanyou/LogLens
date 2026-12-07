'use strict';

/**
 * 审计日志服务：查询与导出共用同一套「权限 + 筛选」实现。
 *
 * 关键约束：listAuditLogs 与 exportAuditLogsCsv 都必须先经过
 * resolveTargetProject，禁止各自实现权限判断，避免权限边界分叉。
 */
const { resolveTargetProject, normalizeParam } = require('./auth');
const { listAll } = require('./audit-log-store');
const { toCsv, COLUMNS } = require('./csv');

/**
 * 统一筛选 + 权限入口。
 *
 * @param {object} params
 * @param {object} params.user        已认证用户（必须）
 * @param {string} [params.projectId] 可选，管理员可跨项目；普通成员越权 -> 403
 * @param {string} [params.operatorId] 可选，精确匹配（区分大小写）；空串/空白视为未传
 * @returns {Array<object>} 过滤后的审计日志
 */
function selectAuditLogs({ user, projectId, operatorId } = {}) {
  // 唯一权限判断点
  const targetProject = resolveTargetProject(user, projectId);
  const targetOperator = normalizeParam(operatorId);

  return listAll().filter((log) => {
    if (targetProject !== undefined && log.projectId !== targetProject) {
      return false;
    }
    if (targetOperator !== undefined && log.operatorId !== targetOperator) {
      return false;
    }
    return true;
  });
}

/**
 * 查询接口使用的列表结果。
 */
function listAuditLogs(params) {
  return selectAuditLogs(params);
}

/**
 * 导出接口：复用同一筛选 + 权限实现，一次性返回全部筛选结果的 CSV。
 * 不分页、不走异步任务队列。
 */
function exportAuditLogsCsv(params) {
  const records = selectAuditLogs(params);
  return {
    csv: toCsv(records, COLUMNS),
    count: records.length
  };
}

module.exports = {
  selectAuditLogs,
  listAuditLogs,
  exportAuditLogsCsv
};
