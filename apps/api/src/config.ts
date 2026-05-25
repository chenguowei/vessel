import { z } from 'zod';
import 'dotenv/config';

const ConfigSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().default(3000),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 chars'),
  ANTHROPIC_API_KEY: z.string().optional(),
  DB_URL: z.string().default('./data/newvessel.db'),
  LOG_LEVEL: z.string().default('info'),
  HOOK_WRAPPER_PATH: z.string().default('./apps/api/scripts/hook-wrapper.sh'),
  SEARCH_API_KEY: z.string().optional(),
});

export type AppConfig = z.infer<typeof ConfigSchema>;

const parsed = ConfigSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid config:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const config: AppConfig = parsed.data;
