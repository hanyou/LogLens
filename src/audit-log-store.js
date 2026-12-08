'use strict';

/**
 * 审计日志数据源（内存 demo 数据）。
 * 字段：id, projectId, operatorId, action, createdAt
 */
const AUDIT_LOGS = [
  {
    id: 'log-1',
    projectId: 'proj-a',
    operatorId: 'u-alice',
    action: 'project.update',
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  {
    id: 'log-2',
    projectId: 'proj-a',
    operatorId: 'u-alice',
    action: 'member.invite',
    createdAt: '2026-01-02T00:00:00.000Z'
  },
  {
    id: 'log-3',
    projectId: 'proj-a',
    operatorId: 'u-carol',
    action: 'log.view',
    createdAt: '2026-01-03T00:00:00.000Z'
  },
  {
    id: 'log-4',
    projectId: 'proj-b',
    operatorId: 'u-bob',
    action: 'project.delete',
    createdAt: '2026-01-04T00:00:00.000Z'
  },
  {
    id: 'log-5',
    projectId: 'proj-b',
    operatorId: 'u-carol',
    // 含逗号 / 双引号 / 换行，用于验证 CSV 转义
    action: 'note.write, "quoted"\nsecond line',
    createdAt: '2026-01-05T00:00:00.000Z'
  }
];

function listAll() {
  return AUDIT_LOGS.map((log) => ({ ...log }));
}

module.exports = { AUDIT_LOGS, listAll };
