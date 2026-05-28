import pino from 'pino';
import { config } from '../config.js';

const isProd = config.NODE_ENV === 'production';

export const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'newvessel-api', env: config.NODE_ENV },
  formatters: { level: (label) => ({ level: label }) },
  timestamp: pino.stdTimeFunctions.isoTime,
  // ADR-0011 红线 3:portal 注入的 runtimeEnv(GH_TOKEN 等)绝不能进 log。
  // 同时屏蔽 Authorization 头(App API Key 也是 Bearer)。
  redact: {
    paths: [
      'req.body.env',
      'request.body.env',
      'body.env',
      'env',
      'req.headers.authorization',
      'request.headers.authorization',
      'headers.authorization',
    ],
    censor: '[redacted]',
    remove: false,
  },
  transport: isProd
    ? undefined
    : { target: 'pino-pretty', options: { singleLine: true, colorize: true } },
});
