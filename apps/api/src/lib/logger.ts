import pino from 'pino';
import { config } from '../config.js';

const isProd = config.NODE_ENV === 'production';

export const logger = pino({
  level: config.LOG_LEVEL,
  base: { service: 'newvessel-api', env: config.NODE_ENV },
  formatters: { level: (label) => ({ level: label }) },
  timestamp: pino.stdTimeFunctions.isoTime,
  transport: isProd
    ? undefined
    : { target: 'pino-pretty', options: { singleLine: true, colorize: true } },
});
