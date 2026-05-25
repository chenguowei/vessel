import { db } from '../../db/client.js';
import { users, tenants, tenantQuotas } from '../../db/schema.js';
import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { id as makeId } from '../../lib/id.js';
import { Errors } from '../../lib/errors.js';
import type { Role } from '@newvessel/shared';

export const authService = {
  async login(email: string, password: string) {
    const user = await db.query.users.findFirst({ where: eq(users.email, email) });
    if (!user) throw Errors.invalidCredentials();
    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) throw Errors.invalidCredentials();
    return user;
  },

  async usersTableEmpty(): Promise<boolean> {
    const r = await db.query.users.findFirst();
    return !r;
  },

  /** 首次部署 bootstrap;CLI 与 /auth/register 共用此函数。 */
  async bootstrap(opts: { tenantName: string; email: string; password: string }) {
    const empty = await this.usersTableEmpty();
    if (!empty) throw Errors.bootstrapDone();

    const tenantId = makeId('ten');
    const userId = makeId('usr');
    const hash = await bcrypt.hash(opts.password, 12);

    db.transaction((tx) => {
      tx.insert(tenants).values({ id: tenantId, name: opts.tenantName }).run();
      tx.insert(users).values({
        id: userId,
        tenantId,
        email: opts.email,
        passwordHash: hash,
        role: 'admin',
      }).run();
      tx.insert(tenantQuotas).values({ tenantId }).run();
    });

    return { tenantId, userId };
  },

  async createUser(opts: {
    tenantId: string;
    email: string;
    password: string;
    role: Role;
  }) {
    const userId = makeId('usr');
    const hash = await bcrypt.hash(opts.password, 12);
    await db.insert(users).values({
      id: userId,
      tenantId: opts.tenantId,
      email: opts.email,
      passwordHash: hash,
      role: opts.role,
    });
    return userId;
  },
};
