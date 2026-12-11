'use strict';

/**
 * 归档定时器：只负责「何时触发」，不知道归档细节。
 *
 * 策略：固定周期轮询 + 「本地日键」去重（无需任何第三方依赖，也无需 fake-timer 库）。
 * - 每 pollIntervalMs 执行一次 tick()；
 * - tick(now) 用注入时钟的**本地**时间算日键 YYYY-MM-DD 与本地小时；
 * - 当本地小时 >= hour 且日键与上次触发的日键不同时触发一次 task(now)，随后记录日键；
 * - start() 时重置日键，因此进程在 02:00 之后启动会在首个 tick 补跑当天任务（避免漏跑）；
 * - 同一本地日的后续 tick（如 02:00:01）不再触发；跨日新日键再次触发；
 * - task 抛错时记录错误且不更新日键 → 下一个周期重试，进程不崩溃。
 *
 * 触发时刻按服务器本地时间（与数据中的 UTC 时间戳互不影响：cutoff 由 UTC ISO 计算）。
 */
const DEFAULT_HOUR = 2;
const DEFAULT_POLL_INTERVAL_MS = 60 * 1000;

function pad2(value) {
  return String(value).padStart(2, '0');
}

/** 本地日键，例如 2026-03-01（必须使用本地 getter，不能使用 UTC getter）。 */
function localDayKey(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function toDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('archive-scheduler: now 不是有效时间');
  }
  return date;
}

function reportError(logger, message, meta) {
  if (logger && typeof logger.error === 'function') {
    logger.error(message, meta);
    return;
  }
  // logger 未提供 error 时退回 console，保证错误不被静默吞掉
  console.error(message, meta);
}

/**
 * @param {object} deps
 * @param {(now: Date) => void} deps.task 到点执行的任务
 * @param {() => Date} [deps.clock] 时钟（可注入以便确定性测试）
 * @param {object} [deps.timer] 提供 setInterval / clearInterval 的对象（默认 globalThis）
 * @param {number} [deps.hour=2] 本地触发小时 0..23
 * @param {number} [deps.pollIntervalMs=60000] 轮询周期
 * @param {object} [deps.logger=console] 日志
 */
function createArchiveScheduler({
  task,
  clock = () => new Date(),
  timer = globalThis,
  hour = DEFAULT_HOUR,
  pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
  logger = console
} = {}) {
  if (typeof task !== 'function') {
    throw new TypeError('createArchiveScheduler: task 必须是函数');
  }
  if (typeof clock !== 'function') {
    throw new TypeError('createArchiveScheduler: clock 必须是函数');
  }
  if (!timer || typeof timer.setInterval !== 'function' || typeof timer.clearInterval !== 'function') {
    throw new TypeError('createArchiveScheduler: timer 必须提供 setInterval/clearInterval');
  }
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) {
    throw new RangeError('createArchiveScheduler: hour 必须是 0..23 的整数');
  }
  if (typeof pollIntervalMs !== 'number' || !Number.isFinite(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new RangeError('createArchiveScheduler: pollIntervalMs 必须是大于 0 的有限数字');
  }

  // 用 null 标记未运行：假 timer 可能返回 0，不能用 handle !== undefined 判断
  let handle = null;
  let lastTriggeredDayKey = null;

  /**
   * 判定并执行一次触发检查（公开为测试接缝；生产由 setInterval 驱动）。
   * @param {Date} [now=clock()] 当前时间
   * @returns {boolean} 本次是否触发了任务
   */
  function tick(now = clock()) {
    const at = toDate(now);

    // 本地小时未到触发时刻
    if (at.getHours() < hour) return false;

    const dayKey = localDayKey(at);
    if (dayKey === lastTriggeredDayKey) return false;

    try {
      task(at);
    } catch (err) {
      // 失败不更新日键 → 下一个周期重试；异常不外抛，避免进程崩溃
      reportError(logger, '[archive-scheduler] 归档任务执行失败，将在下一个周期重试', {
        now: at.toISOString(),
        error: err && err.message
      });
      return false;
    }

    lastTriggeredDayKey = dayKey;
    return true;
  }

  /** 启动定时器（幂等：重复调用不会创建多个定时器）。 */
  function start() {
    if (handle !== null) return false;
    lastTriggeredDayKey = null;
    handle = timer.setInterval(() => {
      try {
        tick();
      } catch (err) {
        // clock 或 now 异常也不能让常驻进程崩溃
        reportError(logger, '[archive-scheduler] 触发检查异常', {
          error: err && err.message
        });
      }
    }, pollIntervalMs);
    return true;
  }

  /** 停止定时器（幂等）。 */
  function stop() {
    if (handle === null) return false;
    timer.clearInterval(handle);
    handle = null;
    return true;
  }

  function isRunning() {
    return handle !== null;
  }

  return { start, stop, tick, isRunning };
}

module.exports = { createArchiveScheduler, DEFAULT_HOUR, DEFAULT_POLL_INTERVAL_MS };
