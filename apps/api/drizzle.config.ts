import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';
import { resolve } from 'node:path';

const dbUrl = process.env.DB_URL ?? './data/newvessel.db';
// 把相对路径解析为相对于 monorepo 根(drizzle-kit 在 apps/api 跑,但 .env 里的路径以仓库根为准)
const absUrl = dbUrl.startsWith('/')
  ? dbUrl
  : resolve(process.cwd(), '../..', dbUrl);

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle/migrations',
  dialect: 'sqlite',
  dbCredentials: { url: absUrl },
  verbose: true,
  strict: true,
});
