/**
 * App API Key 管理:
 *  - 由 admin/editor 在 apps/web 里签发,绑死某个 App
 *  - 明文 plaintext 只在 create 响应里出现一次(之后只存 sha256 hash)
 *  - 用于 portal/api → 平台 Outer API 的 Bearer 鉴权
 *
 * 见 ADR-0010 / docs/02-core-concepts/05-portal.md
 */
import { createHash, randomBytes } from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { appApiKeys, apps } from '../../db/schema.js';
import { id as makeId } from '../../lib/id.js';
import { Errors } from '../../lib/errors.js';
import type { AppApiKey, AppApiKeyCreated } from '@newvessel/shared';

const KEY_PREFIX = 'nv_app_';

function sha256Hex(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

function newPlaintext(): string {
  // 32 bytes = 256 bit 熵,base64url 约 43 字符
  return KEY_PREFIX + randomBytes(32).toString('base64url');
}

async function assertAppOwned(tenantId: string, appId: string) {
  const row = await db.query.apps.findFirst({
    where: and(eq(apps.id, appId), eq(apps.tenantId, tenantId)),
  });
  if (!row) throw Errors.notFound('App');
}

function toPublic(row: typeof appApiKeys.$inferSelect): AppApiKey {
  return {
    id: row.id,
    appId: row.appId,
    name: row.name,
    createdAt: row.createdAt ? row.createdAt.getTime() / 1000 : null,
    revokedAt: row.revokedAt ? row.revokedAt.getTime() / 1000 : null,
  };
}

export const apiKeyService = {
  async create(tenantId: string, appId: string, name: string): Promise<AppApiKeyCreated> {
    await assertAppOwned(tenantId, appId);
    const plaintext = newPlaintext();
    const hashedKey = sha256Hex(plaintext);
    const keyId = makeId('akey');
    await db.insert(appApiKeys).values({
      id: keyId,
      appId,
      tenantId,
      name,
      hashedKey,
    });
    const row = await db.query.appApiKeys.findFirst({ where: eq(appApiKeys.id, keyId) });
    return { ...toPublic(row!), plaintext };
  },

  async list(tenantId: string, appId: string): Promise<AppApiKey[]> {
    await assertAppOwned(tenantId, appId);
    const rows = await db.select().from(appApiKeys)
      .where(and(eq(appApiKeys.appId, appId), eq(appApiKeys.tenantId, tenantId)))
      .orderBy(desc(appApiKeys.createdAt));
    return rows.map(toPublic);
  },

  async revoke(tenantId: string, appId: string, keyId: string): Promise<AppApiKey> {
    await assertAppOwned(tenantId, appId);
    const existing = await db.query.appApiKeys.findFirst({
      where: and(
        eq(appApiKeys.id, keyId),
        eq(appApiKeys.appId, appId),
        eq(appApiKeys.tenantId, tenantId),
      ),
    });
    if (!existing) throw Errors.notFound('ApiKey');
    if (existing.revokedAt) return toPublic(existing);
    await db.update(appApiKeys)
      .set({ revokedAt: new Date() })
      .where(eq(appApiKeys.id, keyId));
    const updated = await db.query.appApiKeys.findFirst({ where: eq(appApiKeys.id, keyId) });
    return toPublic(updated!);
  },

  /**
   * 给 Outer API middleware 用:plaintext → {appId, tenantId, keyId} 或 null。
   * 已 revoked 的也返回 null。
   */
  async verifyPlaintext(plaintext: string): Promise<{ appId: string; tenantId: string; keyId: string } | null> {
    if (!plaintext.startsWith(KEY_PREFIX)) return null;
    const hashed = sha256Hex(plaintext);
    const row = await db.query.appApiKeys.findFirst({
      where: and(eq(appApiKeys.hashedKey, hashed), isNull(appApiKeys.revokedAt)),
    });
    if (!row) return null;
    return { appId: row.appId, tenantId: row.tenantId, keyId: row.id };
  },
};
