'use strict';

/**
 * 审计日志归档核心逻辑（无全局副作用，存储与时间全部注入）。
 *
 * 语义：把活跃表中 createdAt 早于「保留窗口截止时间」的记录**移动**到备份表。
 * - 截止时间 cutoff = now - retentionDays（默认 30 天，滚动窗口）；
 * - 边界：createdAt < cutoff 归档；createdAt >= cutoff 保留（严格小于才归档）；
 * - 顺序：先写备份，成功后才从活跃表移除 → 失败不会产生部分归档。
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_RETENTION_DAYS = 30;

/**
 * 把 now 归一化为毫秒时间戳（接受 Date 或有限数字）。
 * @param {Date|number} now
 * @returns {number}
 */
function toTimestamp(now) {
  if (now instanceof Date) {
    const ms = now.getTime();
    if (!Number.isFinite(ms)) {
      throw new TypeError('archiveOnce: now 不是有效时间');
    }
    return ms;
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return now;
  }
  throw new TypeError('archiveOnce: now 必须是 Date 或有限时间戳');
}

/**
 * @param {object} deps
 * @param {{listAll: Function, removeByIds: Function}} deps.activeStore 活跃审计表
 * @param {{append: Function}} deps.backupStore 备份表
 * @param {number} [deps.retentionDays=30] 保留窗口天数（> 0）
 */
function createArchiver({
  activeStore,
  backupStore,
  retentionDays = DEFAULT_RETENTION_DAYS
} = {}) {
  if (
    !activeStore ||
    typeof activeStore.listAll !== 'function' ||
    typeof activeStore.removeByIds !== 'function'
  ) {
    throw new TypeError('createArchiver: activeStore 必须提供 listAll/removeByIds');
  }
  if (!backupStore || typeof backupStore.append !== 'function') {
    throw new TypeError('createArchiver: backupStore 必须提供 append');
  }
  if (
    typeof retentionDays !== 'number' ||
    !Number.isFinite(retentionDays) ||
    retentionDays <= 0
  ) {
    throw new RangeError('createArchiver: retentionDays 必须是大于 0 的有限数字');
  }

  const retentionMs = retentionDays * DAY_MS;

  /** 计算截止时间（ISO 8601 UTC 字符串）。 */
  function computeCutoff(now = new Date()) {
    return new Date(toTimestamp(now) - retentionMs).toISOString();
  }

  /**
   * 执行一次归档。
   * @param {Date|number} [now=new Date()] 本次归档的当前时间（可注入，便于确定性测试）
   * @returns {{cutoff: string, archivedCount: number, archivedIds: string[], remainingCount: number}}
   */
  function archiveOnce(now = new Date()) {
    const nowMs = toTimestamp(now);
    const cutoffMs = nowMs - retentionMs;
    const cutoff = new Date(cutoffMs).toISOString();

    const all = activeStore.listAll();
    // 数值比较 + 严格小于：createdAt 恰好等于 cutoff 的记录保留
    const expired = all.filter((record) => Date.parse(record.createdAt) < cutoffMs);

    if (expired.length === 0) {
      // 空操作：两表均不改动
      return {
        cutoff,
        archivedCount: 0,
        archivedIds: [],
        remainingCount: all.length
      };
    }

    const archivedIds = expired.map((record) => record.id);

    // 1) 先写备份：抛错则整个归档失败，活跃表保持不变
    backupStore.append(expired);
    // 2) 后删活跃：内存 splice，对合法输入不抛错
    activeStore.removeByIds(archivedIds);

    return {
      cutoff,
      archivedCount: archivedIds.length,
      archivedIds,
      remainingCount: activeStore.listAll().length
    };
  }

  return { archiveOnce, computeCutoff };
}

module.exports = { createArchiver, DEFAULT_RETENTION_DAYS, DAY_MS };
