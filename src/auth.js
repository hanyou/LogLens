'use strict';

/**
 * 认证与项目权限（查询接口与导出接口共用，唯一权限入口）。
 *
 * 角色模型沿用最小约定：user.role === 'admin' 为管理员，其余为普通成员。
 * 数据模型里每个用户有唯一所属项目 user.projectId。
 */
const { AuthenticationError, AuthorizationError } = require('./errors');

// demo 用户目录：token -> 用户
const USERS = [
  { id: 'u-admin', token: 'admin-token', role: 'admin', projectId: 'proj-a' },
  { id: 'u-alice', token: 'alice-token', role: 'member', projectId: 'proj-a' },
  { id: 'u-bob', token: 'bob-token', role: 'member', projectId: 'proj-b' }
];

function isAdmin(user) {
  return Boolean(user) && user.role === 'admin';
}

function findUserByToken(token) {
  if (typeof token !== 'string' || token.trim() === '') return null;
  return USERS.find((u) => u.token === token.trim()) || null;
}

/**
 * 从请求头解析当前用户。未登录/凭证无效 -> AuthenticationError(401)。
 * 支持 `Authorization: Bearer <token>`。
 */
function authenticate(headers) {
  const raw = (headers && (headers.authorization || headers.Authorization)) || '';
  const match = /^Bearer\s+(.+)$/i.exec(String(raw).trim());
  const user = match ? findUserByToken(match[1]) : null;
  if (!user) {
    throw new AuthenticationError('Valid bearer token required');
  }
  return user;
}

/**
 * 归一化查询参数：undefined / null / 空串 / 纯空白 都视为“未传”。
 * 返回 undefined 表示未传。
 */
function normalizeParam(value) {
  if (value === undefined || value === null) return undefined;
  if (Array.isArray(value)) {
    // 重复参数时取第一个，避免歧义
    return normalizeParam(value[0]);
  }
  if (typeof value !== 'string') return undefined;
  return value.trim() === '' ? undefined : value;
}

/**
 * 计算本次请求允许访问的目标项目（唯一权限判断点）。
 *
 * - 普通成员：固定只能访问本人所属项目；显式指定其他 projectId -> AuthorizationError(403)。
 * - 管理员：可指定任意 projectId 跨项目访问；不指定时返回 undefined 表示不限制项目。
 *
 * 返回值：string（限定项目）或 undefined（管理员未指定，不限项目）。
 */
function resolveTargetProject(user, requestedProjectId) {
  if (!user) {
    throw new AuthenticationError('Valid bearer token required');
  }
  const requested = normalizeParam(requestedProjectId);

  if (isAdmin(user)) {
    return requested;
  }

  if (requested !== undefined && requested !== user.projectId) {
    throw new AuthorizationError(
      `Not allowed to access audit logs of project ${requested}`
    );
  }
  return user.projectId;
}

module.exports = {
  USERS,
  isAdmin,
  findUserByToken,
  authenticate,
  normalizeParam,
  resolveTargetProject
};
