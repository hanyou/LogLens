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

/**
 * 活跃审计表工厂：以传入数组作为后备存储，便于测试注入独立夹具。
 * - listAll() 返回副本（与模块级 listAll 行为一致）；
 * - removeByIds(ids) 原地移除指定 id 的记录（归档「后删活跃」用），
 *   对合法输入不抛错，返回被移除的记录副本；对不存在的 id 静默忽略。
 */
function createActiveStore(seedLogs = []) {
  if (!Array.isArray(seedLogs)) {
    throw new TypeError('createActiveStore: 入参必须是数组');
  }
  const records = seedLogs;

  function listAllInStore() {
    return records.map((log) => ({ ...log }));
  }

  function removeByIds(ids) {
    const idSet = new Set(Array.isArray(ids) ? ids : []);
    if (idSet.size === 0) return [];

    const removed = [];
    for (let i = records.length - 1; i >= 0; i -= 1) {
      if (idSet.has(records[i].id)) {
        removed.unshift(records.splice(i, 1)[0]);
      }
    }
    return removed.map((log) => ({ ...log }));
  }

  return { listAll: listAllInStore, removeByIds };
}

// 生产默认活跃表实例：直接以 AUDIT_LOGS 为后备，保留外部直接访问该数组的既有语义
const activeStore = createActiveStore(AUDIT_LOGS);

function listAll() {
  return activeStore.listAll();
}

module.exports = { AUDIT_LOGS, listAll, createActiveStore, activeStore };
