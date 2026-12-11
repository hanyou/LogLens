'use strict';

/**
 * 审计日志定时归档测试（AC-1 ~ AC-10）。
 *
 * 约束：
 * - 全部使用独立夹具（createActiveStore([...])）与注入时钟，不改动 src 里的 demo 数据；
 * - 不调用 startArchiveJob()，不依赖真实等待 24 小时；
 * - 运行：npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const { createActiveStore, AUDIT_LOGS, listAll } = require('../src/audit-log-store');
const { createBackupStore } = require('../src/audit-log-backup-store');
const { createArchiver, DEFAULT_RETENTION_DAYS, DAY_MS } = require('../src/audit-log-archiver');
const { createArchiveScheduler } = require('../src/archive-scheduler');
const { readIntEnv } = require('../src/archive-job');

const NOW = new Date('2026-03-01T02:00:00+08:00'); // = 2026-02-28T18:00:00Z

/** 造一条测试记录；createdAt 传 ISO 字符串。 */
function log(id, createdAt, overrides = {}) {
  return {
    id,
    projectId: 'proj-a',
    operatorId: 'u-alice',
    action: 'log.view',
    createdAt,
    ...overrides
  };
}

/** 造一对夹具：活跃表 + 备份表 + 归档器。 */
function setup(records, { retentionDays = 30 } = {}) {
  const activeStore = createActiveStore(records.map((r) => ({ ...r })));
  const backupStore = createBackupStore();
  const archiver = createArchiver({ activeStore, backupStore, retentionDays });
  return { activeStore, backupStore, archiver };
}

// ---------------------------------------------------------------- AC-1 基本归档

test('AC-1 归档 30 天窗口外的记录，窗口内保留', () => {
  const { activeStore, backupStore, archiver } = setup([
    log('old', '2026-01-20T00:00:00.000Z'),
    log('mid', '2026-02-01T00:00:00.000Z'),
    log('new', '2026-02-20T00:00:00.000Z')
  ]);

  const result = archiver.archiveOnce(NOW);

  assert.equal(result.archivedCount, 1);
  assert.equal(result.archivedIds.length, 1);
  assert.equal(result.archivedIds[0], 'old');
  assert.equal(result.cutoff, '2026-01-29T18:00:00.000Z');
  assert.equal(result.remainingCount, 2);

  assert.deepEqual(activeStore.listAll().map((r) => r.id).sort(), ['mid', 'new']);
  assert.deepEqual(backupStore.listAll().map((r) => r.id), ['old']);
});

// ---------------------------------------------------------------- AC-2 边界

test('AC-2 createdAt 恰好等于 cutoff 的记录保留，严格早于的才归档', () => {
  const { activeStore, backupStore, archiver } = setup([]);
  const cutoffMs = Date.parse(archiver.computeCutoff(NOW));

  const boundary = new Date(cutoffMs).toISOString(); // 恰好等于 cutoff
  const justBefore = new Date(cutoffMs - 1).toISOString(); // 早 1 毫秒

  const fixture = setup([
    log('before', justBefore),
    log('exact', boundary),
    log('after', new Date(cutoffMs + 1).toISOString())
  ]);

  const result = fixture.archiver.archiveOnce(NOW);

  assert.deepEqual(result.archivedIds, ['before']);
  assert.deepEqual(fixture.activeStore.listAll().map((r) => r.id).sort(), ['after', 'exact']);
  assert.ok(fixture.backupStore.listAll().every((r) => r.id !== 'exact'));
  // 上面的空夹具未被污染
  assert.equal(activeStore.listAll().length, 0);
  assert.equal(backupStore.listAll().length, 0);
});

// ---------------------------------------------------------------- AC-3 空操作

test('AC-3 无过期记录时为空操作，两表内容不变且不抛错', () => {
  const records = [log('a', '2026-02-10T00:00:00.000Z'), log('b', '2026-02-28T00:00:00.000Z')];
  const { activeStore, backupStore, archiver } = setup(records);

  const result = archiver.archiveOnce(NOW);

  assert.equal(result.archivedCount, 0);
  assert.deepEqual(result.archivedIds, []);
  assert.equal(result.remainingCount, 2);
  assert.deepEqual(activeStore.listAll(), records.map((r) => ({ ...r })));
  assert.deepEqual(backupStore.listAll(), []);
  assert.equal(backupStore.size(), 0);
});

test('AC-3 活跃表为空时归档不抛错', () => {
  const { archiver } = setup([]);
  const result = archiver.archiveOnce(NOW);
  assert.equal(result.archivedCount, 0);
  assert.equal(result.remainingCount, 0);
});

// ---------------------------------------------------------------- AC-4 幂等

test('AC-4 相同 now 连续执行两次：第二次归档 0 条，备份表无重复 id', () => {
  const { activeStore, backupStore, archiver } = setup([
    log('old-1', '2026-01-01T00:00:00.000Z'),
    log('old-2', '2026-01-15T00:00:00.000Z'),
    log('keep', '2026-02-25T00:00:00.000Z')
  ]);

  const first = archiver.archiveOnce(NOW);
  const second = archiver.archiveOnce(NOW);

  assert.equal(first.archivedCount, 2);
  assert.equal(second.archivedCount, 0);
  assert.deepEqual(second.archivedIds, []);
  assert.equal(second.remainingCount, 1);

  const backupIds = backupStore.listAll().map((r) => r.id);
  assert.deepEqual(backupIds.sort(), ['old-1', 'old-2']);
  assert.equal(new Set(backupIds).size, backupIds.length); // 无重复 id
  assert.deepEqual(activeStore.listAll().map((r) => r.id), ['keep']);
});

test('AC-4 备份表拒绝重复 id（第二道防线）', () => {
  const backupStore = createBackupStore();
  const record = log('dup', '2026-01-01T00:00:00.000Z');
  backupStore.append([record]);
  assert.throws(() => backupStore.append([{ ...record }]), /已存在相同 id/);
  assert.equal(backupStore.size(), 1);
});

// ---------------------------------------------------------------- AC-5 数据完整性

test('AC-5 归档记录逐字段相等（含逗号/双引号/换行的 action），id 不变', () => {
  const tricky = log('log-tricky', '2026-01-05T00:00:00.000Z', {
    projectId: 'proj-b',
    operatorId: 'u-carol',
    action: 'note.write, "quoted"\nsecond line'
  });
  const plain = log('log-plain', '2026-01-06T00:00:00.000Z');
  const { backupStore, archiver } = setup([tricky, plain]);

  const result = archiver.archiveOnce(NOW);

  assert.equal(result.archivedCount, 2);
  const archived = backupStore.listAll();
  assert.deepEqual(
    archived,
    [tricky, plain].map((r) => ({ ...r })) // 字段顺序无关的深比较，值必须完全一致
  );
  assert.equal(archived.find((r) => r.id === 'log-tricky').action, 'note.write, "quoted"\nsecond line');
  assert.ok(!Object.keys(archived[0]).includes('extra'));
});

test('AC-5 活跃表 + 备份表记录总数守恒（移动而非复制/删除）', () => {
  const records = [
    log('a', '2026-01-01T00:00:00.000Z'),
    log('b', '2026-01-20T00:00:00.000Z'),
    log('c', '2026-02-20T00:00:00.000Z')
  ];
  const { activeStore, backupStore, archiver } = setup(records);
  const before = activeStore.listAll().length;

  archiver.archiveOnce(NOW);

  assert.equal(activeStore.listAll().length + backupStore.listAll().length, before);
  const allIds = [...activeStore.listAll(), ...backupStore.listAll()].map((r) => r.id).sort();
  assert.deepEqual(allIds, ['a', 'b', 'c']);
});

test('AC-5 备份表 listAll 返回副本，外部修改不影响内部数据', () => {
  const backupStore = createBackupStore();
  backupStore.append([log('x', '2026-01-01T00:00:00.000Z')]);
  const snapshot = backupStore.listAll();
  snapshot[0].action = 'tampered';
  snapshot.push({ id: 'injected' });
  assert.equal(backupStore.listAll().length, 1);
  assert.equal(backupStore.listAll()[0].action, 'log.view');
});

// ---------------------------------------------------------------- AC-6 失败安全

test('AC-6 备份写入失败时抛错，活跃表不变、无部分归档', () => {
  const records = [log('old', '2026-01-01T00:00:00.000Z'), log('keep', '2026-02-20T00:00:00.000Z')];
  const activeStore = createActiveStore(records.map((r) => ({ ...r })));

  let appendCalls = 0;
  const failingBackupStore = {
    append() {
      appendCalls += 1;
      throw new Error('备份存储写入失败');
    },
    listAll: () => []
  };
  const archiver = createArchiver({ activeStore, backupStore: failingBackupStore });

  assert.throws(() => archiver.archiveOnce(NOW), /备份存储写入失败/);
  assert.equal(appendCalls, 1);
  // 先备份后删除：备份失败 → 活跃表一条都不少
  assert.deepEqual(activeStore.listAll().map((r) => r.id).sort(), ['keep', 'old']);
});

test('AC-6 备份表整体校验失败时不产生部分写入', () => {
  const backupStore = createBackupStore();
  backupStore.append([log('existing', '2026-01-01T00:00:00.000Z')]);

  // 批内包含已存在 id：整批拒绝，前一条新记录也不得写入
  assert.throws(() =>
    backupStore.append([
      log('brand-new', '2026-01-02T00:00:00.000Z'),
      log('existing', '2026-01-03T00:00:00.000Z')
    ])
  );
  assert.deepEqual(backupStore.listAll().map((r) => r.id), ['existing']);
});

// ---------------------------------------------------------------- AC-8 不变量

test('AC-8 任意归档后活跃表全部满足 createdAt >= cutoff', () => {
  const { activeStore, archiver } = setup([
    log('a', '2025-12-01T00:00:00.000Z'),
    log('b', '2026-01-10T00:00:00.000Z'),
    log('c', '2026-02-10T00:00:00.000Z'),
    log('d', '2026-02-27T00:00:00.000Z')
  ]);

  const result = archiver.archiveOnce(NOW);
  const cutoffMs = Date.parse(result.cutoff);

  assert.ok(activeStore.listAll().length > 0);
  assert.ok(activeStore.listAll().every((r) => Date.parse(r.createdAt) >= cutoffMs));
});

test('AC-8 保留窗口滚动前移：跨天后重新计算 cutoff，继续归档新滑出窗口的记录', () => {
  const { activeStore, backupStore, archiver } = setup([
    log('jan-01', '2026-01-01T00:00:00.000Z'),
    log('jan-29', '2026-01-29T00:00:00.000Z'),
    log('feb-01', '2026-02-01T00:00:00.000Z'),
    log('feb-20', '2026-02-20T00:00:00.000Z')
  ]);

  // 3/1：cutoff = 2026-01-29T18:00Z → jan-01、jan-29 过期
  const day1 = archiver.archiveOnce(NOW);
  assert.equal(day1.archivedCount, 2);
  assert.deepEqual(activeStore.listAll().map((r) => r.id), ['feb-01', 'feb-20']);

  // 3/10：cutoff = 2026-02-07T18:00Z → feb-01 也已滑出窗口
  const day10 = archiver.archiveOnce(new Date('2026-03-10T02:00:00+08:00'));
  assert.equal(day10.archivedCount, 1);
  assert.deepEqual(day10.archivedIds, ['feb-01']);
  assert.deepEqual(activeStore.listAll().map((r) => r.id), ['feb-20']);

  assert.deepEqual(backupStore.listAll().map((r) => r.id), ['jan-01', 'jan-29', 'feb-01']);
});

// ---------------------------------------------------------------- AC-7 调度触发

/** 假 timer：记录注册的 interval，并可手动 fire。 */
function createFakeTimer() {
  const intervals = new Map();
  let nextId = 1;
  return {
    setIntervalCalls: 0,
    setInterval(fn, ms) {
      this.setIntervalCalls += 1;
      const id = nextId;
      nextId += 1;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    get activeCount() {
      return intervals.size;
    },
    fire() {
      for (const { fn } of [...intervals.values()]) fn();
    }
  };
}

/** 本地时间构造，避免测试受运行环境时区影响。 */
function localDate(year, month, day, hour, minute, second = 0) {
  return new Date(year, month - 1, day, hour, minute, second, 0);
}

function createRecordingLogger() {
  const errors = [];
  return {
    errors,
    error(message, meta) {
      errors.push({ message, meta });
    },
    info() {},
    warn() {}
  };
}

test('AC-7 本地 02:00 触发一次，02:00:01 不重复，次日 02:00 再触发', () => {
  const calls = [];
  const scheduler = createArchiveScheduler({
    task: (now) => calls.push(now),
    hour: 2,
    logger: createRecordingLogger()
  });

  assert.equal(scheduler.tick(localDate(2026, 3, 1, 1, 59, 59)), false);
  assert.equal(calls.length, 0);

  assert.equal(scheduler.tick(localDate(2026, 3, 1, 2, 0, 0)), true);
  assert.equal(calls.length, 1);

  // 同一本地日的后续 tick 不再触发
  assert.equal(scheduler.tick(localDate(2026, 3, 1, 2, 0, 1)), false);
  assert.equal(scheduler.tick(localDate(2026, 3, 1, 23, 59, 0)), false);
  assert.equal(calls.length, 1);

  // 跨日再次到达 02:00 → 再触发一次
  assert.equal(scheduler.tick(localDate(2026, 3, 2, 2, 0, 0)), true);
  assert.equal(calls.length, 2);
});

test('AC-7 任务收到的 now 即注入时钟的时间，且归档在 02:00 被执行', () => {
  const activeStore = createActiveStore([log('old', '2026-01-01T00:00:00.000Z')]);
  const backupStore = createBackupStore();
  const archiver = createArchiver({ activeStore, backupStore });

  const firedAt = [];
  const scheduler = createArchiveScheduler({
    task: (now) => {
      firedAt.push(now.toISOString());
      archiver.archiveOnce(now);
    },
    hour: 2,
    logger: createRecordingLogger()
  });

  const at = localDate(2026, 3, 1, 2, 0, 0);
  scheduler.tick(at);

  assert.deepEqual(firedAt, [at.toISOString()]);
  assert.equal(activeStore.listAll().length, 0);
  assert.deepEqual(backupStore.listAll().map((r) => r.id), ['old']);
});

test('AC-7 start() 幂等：重复调用只注册一个定时器；stop() 后不再触发', () => {
  const timer = createFakeTimer();
  const calls = [];
  const scheduler = createArchiveScheduler({
    task: () => calls.push(Date.now()),
    clock: () => localDate(2026, 3, 1, 2, 0, 0),
    timer,
    hour: 2,
    pollIntervalMs: 60_000,
    logger: createRecordingLogger()
  });

  assert.equal(scheduler.start(), true);
  assert.equal(scheduler.start(), false);
  assert.equal(timer.setIntervalCalls, 1);
  assert.equal(timer.activeCount, 1);
  assert.equal(scheduler.isRunning(), true);

  timer.fire(); // 02:00 → 触发一次
  assert.equal(calls.length, 1);

  assert.equal(scheduler.stop(), true);
  assert.equal(scheduler.stop(), false);
  assert.equal(timer.activeCount, 0);
  assert.equal(scheduler.isRunning(), false);

  timer.fire();
  assert.equal(calls.length, 1); // 已停止，不会再触发
});

test('AC-7 任务抛错被 logger.error 记录，进程不崩溃，下个周期重试', () => {
  const logger = createRecordingLogger();
  let attempts = 0;
  const scheduler = createArchiveScheduler({
    task: () => {
      attempts += 1;
      throw new Error('归档炸了');
    },
    hour: 2,
    logger
  });

  const at = localDate(2026, 3, 1, 2, 0, 0);
  assert.equal(scheduler.tick(at), false); // 不外抛
  assert.equal(attempts, 1);
  assert.equal(logger.errors.length, 1);
  assert.match(logger.errors[0].message, /归档任务执行失败/);
  assert.equal(logger.errors[0].meta.error, '归档炸了');

  // 失败未更新日键 → 同一本地日下一个 tick 重试
  assert.equal(scheduler.tick(localDate(2026, 3, 1, 2, 1, 0)), false);
  assert.equal(attempts, 2);
  assert.equal(logger.errors.length, 2);
});

test('AC-7 进程在 02:00 之后启动时首个 tick 补跑当天任务（不漏跑）', () => {
  const calls = [];
  const scheduler = createArchiveScheduler({
    task: () => calls.push('run'),
    hour: 2,
    logger: createRecordingLogger()
  });

  assert.equal(scheduler.tick(localDate(2026, 3, 1, 9, 30, 0)), true);
  assert.equal(calls.length, 1);
  assert.equal(scheduler.tick(localDate(2026, 3, 1, 9, 31, 0)), false);
});

test('AC-7 start() 重置日键，stop 后再 start 可再次触发', () => {
  const timer = createFakeTimer();
  let calls = 0;
  const scheduler = createArchiveScheduler({
    task: () => {
      calls += 1;
    },
    clock: () => localDate(2026, 3, 1, 3, 0, 0),
    timer,
    hour: 2,
    logger: createRecordingLogger()
  });

  scheduler.start();
  timer.fire();
  assert.equal(calls, 1);
  scheduler.stop();
  scheduler.start();
  timer.fire();
  assert.equal(calls, 2);
  scheduler.stop();
});

// ---------------------------------------------------------------- 参数校验

test('构造参数非法时快速失败（避免静默错误配置）', () => {
  assert.throws(() => createArchiver({ backupStore: createBackupStore() }), /activeStore/);
  assert.throws(() => createArchiver({ activeStore: createActiveStore([]) }), /backupStore/);
  assert.throws(
    () => createArchiver({ activeStore: createActiveStore([]), backupStore: createBackupStore(), retentionDays: 0 }),
    /retentionDays/
  );
  assert.throws(() => createArchiveScheduler({}), /task/);
  assert.throws(() => createArchiveScheduler({ task: () => {}, hour: 24 }), /hour/);
  assert.throws(() => createArchiveScheduler({ task: () => {}, hour: 2.5 }), /hour/);
  assert.throws(() => createArchiveScheduler({ task: () => {}, pollIntervalMs: 0 }), /pollIntervalMs/);
  assert.throws(() => createArchiver({
    activeStore: createActiveStore([]),
    backupStore: createBackupStore()
  }).archiveOnce('not-a-date'), /now/);
});

test('常量与默认值符合需求定型（30 天窗口、02:00 触发）', () => {
  assert.equal(DEFAULT_RETENTION_DAYS, 30);
  assert.equal(DAY_MS, 86_400_000);
  const { archiver } = setup([]);
  // 默认 retentionDays=30：cutoff 恰好比 now 早 30 天
  assert.equal(Date.parse(NOW) - Date.parse(archiver.computeCutoff(NOW)), 30 * DAY_MS);
});

test('环境变量解析：非法值回退默认值并告警', () => {
  const warns = [];
  const logger = { warn: (msg) => warns.push(msg) };
  const name = 'AUDIT_ARCHIVE_HOUR';

  assert.equal(readIntEnv(name, 2, { min: 0, max: 23 }, logger), 2); // 未设置
  process.env[name] = '5';
  try {
    assert.equal(readIntEnv(name, 2, { min: 0, max: 23 }, logger), 5);
    process.env[name] = '99';
    assert.equal(readIntEnv(name, 2, { min: 0, max: 23 }, logger), 2);
    process.env[name] = 'abc';
    assert.equal(readIntEnv(name, 2, { min: 0, max: 23 }, logger), 2);
  } finally {
    delete process.env[name];
  }
  assert.equal(warns.length, 2);
});

// ---------------------------------------------------------------- AC-9 兼容性

test('AC-9 导入 server.js 不启动归档定时器，demo 数据保持原样', () => {
  const realSetInterval = globalThis.setInterval;
  let registered = 0;
  globalThis.setInterval = (...args) => {
    registered += 1;
    return realSetInterval(...args);
  };
  try {
    delete require.cache[require.resolve('../src/server')];
    require('../src/server');
  } finally {
    globalThis.setInterval = realSetInterval;
  }

  assert.equal(registered, 0, 'require("../src/server") 不应注册任何定时器');
  // demo 数据未被归档改动
  assert.equal(AUDIT_LOGS.length, 5);
  assert.deepEqual(listAll().map((r) => r.id), ['log-1', 'log-2', 'log-3', 'log-4', 'log-5']);
});

test('AC-9 归档只影响注入的夹具，不影响默认 demo 活跃表', () => {
  const fixture = setup([log('old', '2026-01-01T00:00:00.000Z')]);
  fixture.archiver.archiveOnce(NOW);

  assert.equal(AUDIT_LOGS.length, 5);
  assert.equal(listAll().length, 5);
});

// ---------------------------------------------------------------- AC-10 结果可观测

test('AC-10 archiveOnce 返回结构化结果（cutoff/archivedCount/archivedIds/remainingCount）', () => {
  const { archiver } = setup([
    log('old-1', '2026-01-01T00:00:00.000Z'),
    log('old-2', '2026-01-02T00:00:00.000Z'),
    log('keep', '2026-02-20T00:00:00.000Z')
  ]);

  const result = archiver.archiveOnce(NOW);

  assert.deepEqual(Object.keys(result).sort(), [
    'archivedCount',
    'archivedIds',
    'cutoff',
    'remainingCount'
  ]);
  assert.equal(typeof result.cutoff, 'string');
  assert.match(result.cutoff, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(typeof result.archivedCount, 'number');
  assert.ok(Array.isArray(result.archivedIds));
  assert.ok(result.archivedIds.every((id) => typeof id === 'string'));
  assert.equal(typeof result.remainingCount, 'number');
  assert.equal(result.archivedCount, 2);
  assert.equal(result.remainingCount, 1);
  assert.deepEqual(result.archivedIds.sort(), ['old-1', 'old-2']);
});
