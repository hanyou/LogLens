'use strict';

/**
 * 审计日志服务测试：按操作人筛选、CSV 导出、权限边界。
 * 运行：npm test
 */
const test = require('node:test');
const assert = require('node:assert/strict');

const {
  listAuditLogs,
  exportAuditLogsCsv,
  selectAuditLogs
} = require('../src/audit-log-service');
const { authenticate, resolveTargetProject } = require('../src/auth');
const { AuthorizationError, AuthenticationError } = require('../src/errors');
const { toCsv, escapeCsvField, COLUMNS } = require('../src/csv');
const { createServer } = require('../src/server');

const ADMIN = authenticate({ authorization: 'Bearer admin-token' });
const ALICE = authenticate({ authorization: 'Bearer alice-token' }); // proj-a 成员
const BOB = authenticate({ authorization: 'Bearer bob-token' }); // proj-b 成员

/**
 * 极简 RFC4180 解析器，仅用于测试回读，验证转义可无损还原。
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && text[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i += 1;
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

// ---------------------------------------------------------------- 查询筛选

test('不传 operatorId 时返回该项目全部记录', () => {
  const items = listAuditLogs({ user: ALICE, projectId: 'proj-a' });
  assert.deepEqual(
    items.map((i) => i.id).sort(),
    ['log-1', 'log-2', 'log-3']
  );
});

test('传 operatorId 时仅返回该操作人的记录（精确匹配）', () => {
  const items = listAuditLogs({ user: ALICE, operatorId: 'u-alice' });
  assert.equal(items.length, 2);
  assert.ok(items.every((i) => i.operatorId === 'u-alice'));
  assert.deepEqual(items.map((i) => i.id).sort(), ['log-1', 'log-2']);
});

test('operatorId 精确匹配区分大小写，不做模糊/前缀匹配', () => {
  assert.equal(listAuditLogs({ user: ALICE, operatorId: 'u-Alice' }).length, 0);
  assert.equal(listAuditLogs({ user: ALICE, operatorId: 'u-ali' }).length, 0);
});

test('operatorId 为空串或纯空白视为未传，不参与过滤', () => {
  const baseline = listAuditLogs({ user: ALICE }).length;
  assert.equal(listAuditLogs({ user: ALICE, operatorId: '' }).length, baseline);
  assert.equal(listAuditLogs({ user: ALICE, operatorId: '   ' }).length, baseline);
});

test('operatorId 无匹配记录时返回空结果集', () => {
  assert.deepEqual(listAuditLogs({ user: ALICE, operatorId: 'nobody' }), []);
});

test('operatorId 与 projectId 筛选叠加生效', () => {
  const items = listAuditLogs({
    user: ADMIN,
    projectId: 'proj-b',
    operatorId: 'u-carol'
  });
  assert.deepEqual(items.map((i) => i.id), ['log-5']);
});

// ---------------------------------------------------------------- 数据权限

test('普通成员不指定 projectId 时仅返回本人所属项目数据', () => {
  const items = listAuditLogs({ user: ALICE });
  assert.ok(items.length > 0);
  assert.ok(items.every((i) => i.projectId === 'proj-a'));
});

test('普通成员指定非本项目 projectId 查询返回 403', () => {
  assert.throws(
    () => listAuditLogs({ user: ALICE, projectId: 'proj-b' }),
    (err) => err instanceof AuthorizationError && err.status === 403
  );
});

test('普通成员指定非本项目 projectId 导出返回 403', () => {
  assert.throws(
    () => exportAuditLogsCsv({ user: ALICE, projectId: 'proj-b' }),
    (err) => err instanceof AuthorizationError && err.status === 403
  );
});

test('管理员可通过 projectId 跨项目查询/导出', () => {
  const items = listAuditLogs({ user: ADMIN, projectId: 'proj-b' });
  assert.deepEqual(items.map((i) => i.id).sort(), ['log-4', 'log-5']);

  const { csv, count } = exportAuditLogsCsv({ user: ADMIN, projectId: 'proj-b' });
  assert.equal(count, 2);
  assert.match(csv, /log-4/);
  assert.match(csv, /log-5/);
});

test('管理员不指定 projectId 时不限制项目', () => {
  const items = listAuditLogs({ user: ADMIN });
  assert.equal(items.length, 5);
});

test('查询与导出共用同一权限入口（越权行为一致）', () => {
  // 同一 user + params，两者要么都成功要么都 403
  for (const projectId of ['proj-a', 'proj-b']) {
    let listErr = null;
    let exportErr = null;
    try {
      listAuditLogs({ user: ALICE, projectId });
    } catch (e) {
      listErr = e;
    }
    try {
      exportAuditLogsCsv({ user: ALICE, projectId });
    } catch (e) {
      exportErr = e;
    }
    assert.equal(Boolean(listErr), Boolean(exportErr));
    if (listErr) {
      assert.equal(listErr.status, 403);
      assert.equal(exportErr.status, 403);
    }
  }
  // resolveTargetProject 是唯一权限判断点
  assert.equal(resolveTargetProject(ALICE, 'proj-a'), 'proj-a');
  assert.equal(resolveTargetProject(ADMIN, 'proj-b'), 'proj-b');
  assert.equal(resolveTargetProject(ADMIN, undefined), undefined);
});

test('未认证/无效凭证抛 401', () => {
  assert.throws(
    () => authenticate({}),
    (err) => err instanceof AuthenticationError && err.status === 401
  );
  assert.throws(
    () => authenticate({ authorization: 'Bearer nope' }),
    (err) => err instanceof AuthenticationError && err.status === 401
  );
});

// ---------------------------------------------------------------- CSV 内容

test('CSV 含 id,projectId,operatorId,action,createdAt 五列表头', () => {
  assert.deepEqual(COLUMNS, [
    'id',
    'projectId',
    'operatorId',
    'action',
    'createdAt'
  ]);
  const { csv } = exportAuditLogsCsv({ user: ALICE, operatorId: 'u-alice' });
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'id,projectId,operatorId,action,createdAt');
  assert.equal(lines[1], 'log-1,proj-a,u-alice,project.update,2026-01-01T00:00:00.000Z');
});

test('CSV 字段含逗号/双引号/换行时按 RFC4180 转义', () => {
  assert.equal(escapeCsvField('plain'), 'plain');
  assert.equal(escapeCsvField('a,b'), '"a,b"');
  assert.equal(escapeCsvField('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCsvField('line1\nline2'), '"line1\nline2"');
  assert.equal(escapeCsvField('line1\r\nline2'), '"line1\r\nline2"');
  assert.equal(escapeCsvField(undefined), '');
  assert.equal(escapeCsvField(null), '');

  const { csv } = exportAuditLogsCsv({
    user: ADMIN,
    projectId: 'proj-b',
    operatorId: 'u-carol'
  });
  // log-5 的 action 含逗号/双引号/换行 -> 整字段被引号包裹，内部引号加倍
  const expectedRow =
    'log-5,proj-b,u-carol,"note.write, ""quoted""\nsecond line",' +
    '2026-01-05T00:00:00.000Z';
  assert.ok(
    csv.includes(expectedRow),
    `CSV 应包含正确转义的行，实际为:\n${csv}`
  );

  // 用 RFC4180 解析器回读，字段必须无损还原
  const parsed = parseCsv(csv);
  assert.deepEqual(parsed[0], COLUMNS);
  assert.deepEqual(parsed[1], [
    'log-5',
    'proj-b',
    'u-carol',
    'note.write, "quoted"\nsecond line',
    '2026-01-05T00:00:00.000Z'
  ]);
});

test('空筛选结果导出为仅含表头的 CSV', () => {
  const { csv, count } = exportAuditLogsCsv({
    user: ALICE,
    operatorId: 'nobody'
  });
  assert.equal(count, 0);
  assert.equal(csv, 'id,projectId,operatorId,action,createdAt\r\n');
});

test('导出返回当前筛选结果的全部记录（不分页）', () => {
  const listed = selectAuditLogs({ user: ADMIN });
  const { csv, count } = exportAuditLogsCsv({ user: ADMIN });
  assert.equal(count, listed.length);
  const dataLines = csv.trimEnd().split('\r\n').length - 1;
  assert.equal(dataLines, listed.length);
});

test('toCsv 对任意记录顺序保持列顺序', () => {
  const csv = toCsv([{ action: 'x', id: '1' }]);
  assert.equal(csv, 'id,projectId,operatorId,action,createdAt\r\n1,,,x,\r\n');
});

// ---------------------------------------------------------------- HTTP 层

async function withServer(fn) {
  const server = createServer({ now: new Date('2026-02-03T04:05:06.789Z') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function get(base, path, token) {
  return fetch(base + path, {
    headers: token ? { authorization: `Bearer ${token}` } : {}
  });
}

test('HTTP: GET /api/audit-logs 支持 operatorId 筛选', async () => {
  await withServer(async (base) => {
    const filtered = await get(base, '/api/audit-logs?operatorId=u-alice', 'alice-token');
    assert.equal(filtered.status, 200);
    const body = await filtered.json();
    assert.equal(body.total, 2);
    assert.ok(body.items.every((i) => i.operatorId === 'u-alice'));

    const all = await get(base, '/api/audit-logs', 'alice-token');
    const allBody = await all.json();
    assert.equal(allBody.total, 3);
  });
});

test('HTTP: GET /api/audit-logs/export 返回 CSV 与下载响应头', async () => {
  await withServer(async (base) => {
    const res = await get(
      base,
      '/api/audit-logs/export?projectId=proj-b&operatorId=u-carol',
      'admin-token'
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'text/csv; charset=utf-8');
    const disposition = res.headers.get('content-disposition');
    assert.match(disposition, /^attachment; filename="audit-logs-[^"]+\.csv"$/);
    assert.equal(
      disposition,
      'attachment; filename="audit-logs-2026-02-03T04-05-06-789Z.csv"'
    );

    const text = await res.text();
    assert.ok(text.startsWith('id,projectId,operatorId,action,createdAt\r\n'));
    assert.ok(text.includes('log-5'));
    assert.ok(!text.includes('log-1'));
  });
});

test('HTTP: 普通成员越权查询与导出均返回 403', async () => {
  await withServer(async (base) => {
    const listRes = await get(base, '/api/audit-logs?projectId=proj-b', 'alice-token');
    assert.equal(listRes.status, 403);

    const exportRes = await get(
      base,
      '/api/audit-logs/export?projectId=proj-b',
      'alice-token'
    );
    assert.equal(exportRes.status, 403);
    // 403 不得泄露任何数据
    assert.equal(exportRes.headers.get('content-type'), 'application/json; charset=utf-8');
    const body = await exportRes.json();
    assert.ok(!JSON.stringify(body).includes('log-4'));
  });
});

test('HTTP: 管理员可用 projectId 跨项目查询/导出', async () => {
  await withServer(async (base) => {
    const listRes = await get(base, '/api/audit-logs?projectId=proj-b', 'admin-token');
    assert.equal(listRes.status, 200);
    const body = await listRes.json();
    assert.equal(body.total, 2);

    const exportRes = await get(base, '/api/audit-logs/export?projectId=proj-b', 'admin-token');
    assert.equal(exportRes.status, 200);
    const text = await exportRes.text();
    assert.ok(text.includes('log-4') && text.includes('log-5'));
  });
});

test('HTTP: 未认证请求返回 401（查询与导出一致）', async () => {
  await withServer(async (base) => {
    assert.equal((await get(base, '/api/audit-logs')).status, 401);
    assert.equal((await get(base, '/api/audit-logs/export')).status, 401);
  });
});

test('HTTP: 导出路由不被查询路由吞掉，且非 GET 返回 405', async () => {
  await withServer(async (base) => {
    const exportRes = await get(base, '/api/audit-logs/export', 'alice-token');
    assert.equal(exportRes.status, 200);
    assert.equal(exportRes.headers.get('content-type'), 'text/csv; charset=utf-8');

    const postRes = await fetch(base + '/api/audit-logs/export', {
      method: 'POST',
      headers: { authorization: 'Bearer alice-token' }
    });
    assert.equal(postRes.status, 405);

    const notFound = await get(base, '/api/audit-logs/unknown', 'alice-token');
    assert.equal(notFound.status, 404);
  });
});

test('HTTP: 导出为空结果时返回仅表头 CSV 且 200', async () => {
  await withServer(async (base) => {
    const res = await get(
      base,
      '/api/audit-logs/export?operatorId=nobody',
      'alice-token'
    );
    assert.equal(res.status, 200);
    assert.equal(
      await res.text(),
      'id,projectId,operatorId,action,createdAt\r\n'
    );
  });
});
