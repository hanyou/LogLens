'use strict';

/**
 * HTTP 路由：审计日志查询与 CSV 导出。
 *
 * - GET /api/audit-logs          ?projectId=&operatorId=  -> JSON 列表
 * - GET /api/audit-logs/export   ?projectId=&operatorId=  -> text/csv; charset=utf-8 附件
 *
 * 两个接口共用 authenticate + audit-log-service 的同一套筛选/权限实现。
 */
const http = require('node:http');
const { authenticate } = require('./auth');
const { listAuditLogs, exportAuditLogsCsv } = require('./audit-log-service');

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

function sendCsv(res, csv, filename) {
  const payload = Buffer.from(csv, 'utf8');
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Content-Length': payload.length
  });
  res.end(payload);
}

function exportFilename(now = new Date()) {
  // 形如 audit-logs-2026-01-02T03-04-05-678Z.csv（文件系统安全）
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  return `audit-logs-${stamp}.csv`;
}

/**
 * 路由处理。导出路由必须先于查询路由匹配，避免 /export 被当作普通查询。
 */
function handleRequest(req, res, { now } = {}) {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return sendJson(res, 400, { error: 'Bad Request' });
  }

  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const isList = pathname === '/api/audit-logs';
  const isExport = pathname === '/api/audit-logs/export';

  if (!isList && !isExport) {
    return sendJson(res, 404, { error: 'Not Found' });
  }

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return sendJson(res, 405, { error: 'Method Not Allowed' });
  }

  let user;
  try {
    user = authenticate(req.headers);
  } catch (err) {
    return sendJson(res, err.status || 401, { error: err.message });
  }

  const params = {
    user,
    projectId: url.searchParams.get('projectId'),
    operatorId: url.searchParams.get('operatorId')
  };

  try {
    if (isList) {
      const items = listAuditLogs(params);
      return sendJson(res, 200, { total: items.length, items });
    }
    const { csv, count } = exportAuditLogsCsv(params);
    res.setHeader('X-Total-Count', String(count));
    return sendCsv(res, csv, exportFilename(now));
  } catch (err) {
    if (err && err.status) {
      return sendJson(res, err.status, { error: err.message });
    }
    return sendJson(res, 500, { error: 'Internal Server Error' });
  }
}

function createServer(options = {}) {
  return http.createServer((req, res) => handleRequest(req, res, options));
}

module.exports = { createServer, handleRequest, exportFilename };

/**
 * 生产入口：仅当本文件被直接执行（npm start / node src/server.js）时，
 * 才挂载每日归档定时器并监听端口。
 *
 * 用 require.main 守卫的原因：测试通过 require('../src/server') 导入本模块，
 * 此时不会启动定时器，也就不会用当前时间去归档已过期的 demo 数据。
 */
if (require.main === module) {
  // 延迟 require：非生产入口的加载路径完全不会引入归档相关模块
  const { startArchiveJob } = require('./archive-job');
  startArchiveJob(); // 每日 02:00 归档定时器，与 HTTP 服务同生命周期

  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log(`LogLens listening on ${port}`);
  });
}
