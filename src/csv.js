'use strict';

/**
 * CSV 序列化（RFC4180）。
 *
 * - 含逗号、双引号、CR 或 LF 的字段用双引号包裹，内部双引号加倍。
 * - 记录之间使用 CRLF 分隔（含表头行）。
 */

const COLUMNS = ['id', 'projectId', 'operatorId', 'action', 'createdAt'];
const NEEDS_QUOTING = /[",\r\n]/;

function escapeCsvField(value) {
  if (value === undefined || value === null) return '';
  const str = String(value);
  if (NEEDS_QUOTING.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toCsv(records, columns = COLUMNS) {
  const lines = [columns.map(escapeCsvField).join(',')];
  for (const record of records) {
    lines.push(columns.map((col) => escapeCsvField(record[col])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

module.exports = { COLUMNS, escapeCsvField, toCsv };
