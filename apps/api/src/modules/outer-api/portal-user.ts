/**
 * Outer API 启 session 时需要 sessions.userId 是合法 user FK。portal/api 没有平台用户态
 *(它自己有用户系统),所以平台侧为每个 tenant 维护一个「portal system user」占位行,
 * 在收到第一次 Outer 请求时 lazy 创建。
 *
 * 该用户永远无法登录(passwordHash 是哨兵,不是合法 bcrypt 串)。
 */
import { eq } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { users } from '../../db/schema.js';
import { id as makeId } from '../../lib/id.js';

// 不是合法 bcrypt 串 → 任何登录尝试都会失败
const SYSTEM_PASSWORD_HASH_SENTINEL = '!__portal_system__never_login__';

function systemEmail(tenantId: string): string {
  return `portal-system+${tenantId}@__system__.local`;
}

export async function ensurePortalUser(tenantId: string): Promise<string> {
  const email = systemEmail(tenantId);
  const existing = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (existing) return existing.id;
  const uid = makeId('usr');
  await db.insert(users).values({
    id: uid,
    tenantId,
    email,
    passwordHash: SYSTEM_PASSWORD_HASH_SENTINEL,
    role: 'viewer',
  });
  return uid;
}
