import 'fastify';
import type { UserTokenPayload } from './jwt.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: UserTokenPayload;
  }
}
