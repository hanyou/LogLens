'use strict';

/**
 * 归档任务的生产装配（唯一装配点）：读取配置、绑定默认存储、启动定时器。
 *
 * 配置优先级：显式 options > 环境变量 > 默认值
 * - AUDIT_ARCHIVE_HOUR       触发小时（本地时间，默认 2）
 * - AUDIT_RETENTION_DAYS     保留天数（默认 30）
 * - AUDIT_ARCHIVE_POLL_MS    轮询周期毫秒（默认 60000）
 *
 * 注意：仅由生产入口（src/server.js 的 require.main 守卫）调用；
 * 测试不得调用本函数，以免归档改动 demo 数据。
 */
const { activeStore } = require('./audit-log-store');
const { createBackupStore } = require('./audit-log-backup-store');
const { createArchiver, DEFAULT_RETENTION_DAYS } = require('./audit-log-archiver');
const {
  createArchiveScheduler,
  DEFAULT_HOUR,
  DEFAULT_POLL_INTERVAL_MS
} = require('./archive-scheduler');

/**
 * 读取整型环境变量；缺失 / 非整数 / 越界时回退默认值并告警。
 */
function readIntEnv(name, fallback, { min, max } = {}, logger = console) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;

  const value = Number(String(raw).trim());
  const valid =
    Number.isInteger(value) &&
    (min === undefined || value >= min) &&
    (max === undefined || value <= max);

  if (!valid) {
    const warn = logger && typeof logger.warn === 'function' ? logger.warn.bind(logger) : console.warn;
    warn(`[archive-job] 环境变量 ${name}=${raw} 非法，回退默认值 ${fallback}`);
    return fallback;
  }
  return value;
}

/**
 * 启动每日归档任务。
 * @param {object} [options]
 * @param {number} [options.hour] 本地触发小时
 * @param {number} [options.retentionDays] 保留天数
 * @param {number} [options.pollIntervalMs] 轮询周期
 * @param {object} [options.activeStore] 活跃表（默认生产实例）
 * @param {object} [options.backupStore] 备份表（默认新建内存实例）
 * @param {Function} [options.clock] 时钟
 * @param {object} [options.timer] 定时器宿主
 * @param {object} [options.logger] 日志
 * @returns {{scheduler: object, archiver: object, backupStore: object}}
 */
function startArchiveJob(options = {}) {
  const logger = options.logger ?? console;

  const hour = options.hour ?? readIntEnv('AUDIT_ARCHIVE_HOUR', DEFAULT_HOUR, { min: 0, max: 23 }, logger);
  const retentionDays =
    options.retentionDays ??
    readIntEnv('AUDIT_RETENTION_DAYS', DEFAULT_RETENTION_DAYS, { min: 1 }, logger);
  const pollIntervalMs =
    options.pollIntervalMs ??
    readIntEnv('AUDIT_ARCHIVE_POLL_MS', DEFAULT_POLL_INTERVAL_MS, { min: 1 }, logger);

  const backupStore = options.backupStore ?? createBackupStore();
  const archiver = createArchiver({
    activeStore: options.activeStore ?? activeStore,
    backupStore,
    retentionDays
  });

  const scheduler = createArchiveScheduler({
    hour,
    pollIntervalMs,
    logger,
    ...(options.clock ? { clock: options.clock } : {}),
    ...(options.timer ? { timer: options.timer } : {}),
    task: (now) => {
      const result = archiver.archiveOnce(now);
      const info = logger && typeof logger.info === 'function' ? logger.info.bind(logger) : console.log;
      info('[archive] 审计日志归档完成', result);
    }
  });

  scheduler.start();
  return { scheduler, archiver, backupStore };
}

module.exports = { startArchiveJob, readIntEnv };
