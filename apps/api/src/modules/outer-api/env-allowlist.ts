/**
 * Outer API session env 注入白名单。
 *
 * portal 通过 POST /apps/:appId/sessions 的 `env` 字段传递「运行时上下文」(不是 App 配置):
 * 平台只看 key,允许才透传给 spawn 出来的子进程,业务语义(GitHub / Linear / …)由 portal 自己拼。
 *
 * 详见 docs/05-adr/0011-portal-external-identity-pat.md。
 */
import { HttpError } from '../../lib/errors.js';

export const SESSION_ENV_ALLOWLIST: ReadonlySet<string> = new Set([
  'GH_TOKEN',
  'GH_HOST',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
]);

/**
 * 校验 + 规范化。非白名单 key 一律 400(错误体里**不**带 value,避免泄漏)。
 * 返回的对象只含字符串值,空 key 被过滤。
 */
export function sanitizeSessionEnv(input: Record<string, unknown> | undefined): Record<string, string> {
  if (!input) return {};
  const out: Record<string, string> = {};
  const rejected: string[] = [];
  for (const [k, v] of Object.entries(input)) {
    if (!SESSION_ENV_ALLOWLIST.has(k)) {
      rejected.push(k);
      continue;
    }
    if (typeof v !== 'string') {
      throw new HttpError(400, 'invalid_env_value', `env.${k} 必须为字符串`);
    }
    if (!v) continue;
    out[k] = v;
  }
  if (rejected.length > 0) {
    throw new HttpError(
      400,
      'env_key_not_allowed',
      `env 含未允许的 key: ${rejected.join(', ')}`,
      { allowed: [...SESSION_ENV_ALLOWLIST] },
    );
  }
  return out;
}
