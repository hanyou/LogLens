'use strict';

/**
 * 审计日志备份表（内存实现）。
 *
 * 记录结构与活跃审计表完全一致：id, projectId, operatorId, action, createdAt。
 * 备份表只由归档任务写入，不参与任何查询 / 导出 / 权限判断（v1 无 HTTP 接口）。
 *
 * 写入语义（内存层面原子）：
 * - 先对整批做校验（id 必须为非空字符串，且不与该批或已有记录重复）；
 * - 全部通过后才一次性写入，任何校验失败都不产生部分写入，
 *   从而支撑「重复执行不产生重复 id」与「失败不产生部分归档」。
 */

function assertRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError('backup append: 记录必须是对象');
  }
  if (typeof record.id !== 'string' || record.id === '') {
    throw new TypeError('backup append: 记录 id 必须是非空字符串');
  }
}

function createBackupStore() {
  const records = [];
  const seenIds = new Set();

  /**
   * 追加一批记录到备份表。
   * @param {Array<object>} batch 待追加的记录（不会被修改，内部保存副本）
   * @returns {number} 本次追加的记录条数
   */
  function append(batch) {
    if (!Array.isArray(batch)) {
      throw new TypeError('backup append: 入参必须是数组');
    }

    // 校验阶段：只读不写，保证原子性
    const pendingIds = new Set();
    for (const record of batch) {
      assertRecord(record);
      if (seenIds.has(record.id) || pendingIds.has(record.id)) {
        throw new Error(`backup append: 备份表中已存在相同 id 的记录 ${record.id}`);
      }
      pendingIds.add(record.id);
    }

    // 写入阶段：校验已全部通过，此处不会抛错
    for (const record of batch) {
      seenIds.add(record.id);
      records.push({ ...record });
    }
    return batch.length;
  }

  /** 全量读取（返回副本，外部无法篡改内部数据）。 */
  function listAll() {
    return records.map((record) => ({ ...record }));
  }

  function size() {
    return records.length;
  }

  return { append, listAll, size };
}

module.exports = { createBackupStore };
