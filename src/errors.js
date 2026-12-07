'use strict';

/**
 * 统一错误类型。
 * - AuthenticationError: 未登录 / 凭证无效 -> 401
 * - AuthorizationError:  已登录但越权访问他人项目数据 -> 403
 */
class AuthenticationError extends Error {
  constructor(message) {
    super(message || 'Authentication required');
    this.name = 'AuthenticationError';
    this.status = 401;
  }
}

class AuthorizationError extends Error {
  constructor(message) {
    super(message || 'Forbidden');
    this.name = 'AuthorizationError';
    this.status = 403;
  }
}

module.exports = { AuthenticationError, AuthorizationError };
