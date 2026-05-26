import 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    /** Outer API 鉴权后注入的「当前 API Key 绑定的 App」上下文 */
    outerApp?: {
      id: string;
      tenantId: string;
      keyId: string;
    };
  }
}
