/**
 * Outer API Bearer 鉴权:
 *  - 读 Authorization: Bearer <api-key>
 *  - sha256 后查 app_api_keys 表(未 revoked)
 *  - 校验 URL 的 :appId 与 token 绑定 appId 一致(不一致 403)
 *  - 注入 req.outerApp = { id, tenantId, keyId }
 *
 * 见 ADR-0010 / docs/02-core-concepts/05-portal.md
 */
import type { FastifyRequest, FastifyReply } from 'fastify';
import { Errors } from '../../lib/errors.js';
import { apiKeyService } from '../api-key/service.js';

export async function requireOuterAuth(req: FastifyRequest, _reply: FastifyReply) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) throw Errors.unauthorized();
  const plaintext = header.slice(7).trim();
  if (!plaintext) throw Errors.unauthorized();

  const verified = await apiKeyService.verifyPlaintext(plaintext);
  if (!verified) throw Errors.invalidToken();

  // 强绑:URL 的 :appId 必须与 token 绑定的 appId 一致
  const urlAppId = (req.params as { appId?: string } | undefined)?.appId;
  if (!urlAppId) throw Errors.forbidden('missing appId');
  if (urlAppId !== verified.appId) throw Errors.forbidden('api key does not match appId');

  req.outerApp = { id: verified.appId, tenantId: verified.tenantId, keyId: verified.keyId };
}
