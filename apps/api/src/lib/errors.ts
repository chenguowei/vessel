/**
 * 业务错误。Fastify errorHandler 会把它转 HTTP 响应。
 */
export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly errorCode: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export const Errors = {
  unauthorized: () => new HttpError(401, 'unauthorized', '需要登录'),
  invalidToken: () => new HttpError(401, 'invalid_token', 'token 无效或已过期'),
  invalidCredentials: () => new HttpError(401, 'invalid_credentials', '邮箱或密码错误'),
  forbidden: (msg = '权限不足') => new HttpError(403, 'forbidden', msg),
  notFound: (resource: string) => new HttpError(404, 'not_found', `${resource} 不存在`),
  conflict: (msg: string) => new HttpError(409, 'conflict', msg),
  validationError: (details: Record<string, unknown>) =>
    new HttpError(400, 'validation_error', '请求参数校验失败', details),
  bootstrapDone: () => new HttpError(403, 'bootstrap_done', '系统已初始化,请使用 /auth/login'),
  quotaExceeded: (kind: string) => new HttpError(429, 'quota_exceeded', `${kind} 配额已耗尽`),
};
