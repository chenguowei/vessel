/**
 * CLI bootstrap:首次部署时建首个 tenant + admin user。
 * 用法:
 *   pnpm --filter api bootstrap --tenant "Acme" --email a@b.com --password 'longpwd1234'
 *
 * 必须先跑 `pnpm --filter api db:migrate`。
 */
import { authService } from '../src/modules/auth/service.js';
import { logger } from '../src/lib/logger.js';

interface Args {
  tenant?: string;
  email?: string;
  password?: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a) continue;
    const eq = a.indexOf('=');
    let key: string, val: string;
    if (eq > 0) {
      key = a.slice(2, eq);
      val = a.slice(eq + 1);
    } else {
      key = a.startsWith('--') ? a.slice(2) : a;
      val = argv[++i] ?? '';
    }
    if (key === 'tenant' || key === 'tenant-name') out.tenant = val;
    else if (key === 'email' || key === 'admin-email') out.email = val;
    else if (key === 'password' || key === 'admin-password') out.password = val;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.tenant || !args.email || !args.password) {
    console.error('Usage: bootstrap --tenant "Name" --email user@ex.com --password "<pwd>"');
    process.exit(1);
  }
  if (args.password.length < 8) {
    console.error('密码至少 8 字符');
    process.exit(1);
  }

  const empty = await authService.usersTableEmpty();
  if (!empty) {
    console.error('refuse: users 表不为空。已 bootstrap 过,使用 admin UI/API 添加用户。');
    process.exit(1);
  }

  const r = await authService.bootstrap({
    tenantName: args.tenant,
    email: args.email,
    password: args.password,
  });

  logger.info({ msg: 'bootstrap_done', tenantId: r.tenantId, userId: r.userId, email: args.email });
  console.log(`bootstrap done. tenant=${r.tenantId} admin=${args.email}`);
  process.exit(0);
}

main().catch((err) => {
  console.error('bootstrap failed:', err);
  process.exit(1);
});
