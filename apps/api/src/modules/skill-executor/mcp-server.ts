/**
 * Skill Executor:
 *   - HTTP MCP server `POST /mcp/:agentAlias`(JSON-RPC 2.0)
 *   - 鉴权 = NV session token
 *   - 路由按 alias 反查 session 内 binding,Skill 私有化
 */
import type { FastifyInstance } from 'fastify';
import { verifySessionToken } from '../auth/jwt.js';
import { loadSessionAgentSkills, type SessionAgentSkill } from '../session/repo.js';
import { getHandler } from './registry.js';
import { traceService } from '../trace/service.js';
import { logger } from '../../lib/logger.js';
import type { SkillDefinition, ExecutionContext, SecretsResolver } from '@newvessel/skill-sdk';

interface JsonRpcReq {
  jsonrpc?: '2.0';
  id?: number | string | null;
  method?: string;
  params?: any;
}

const PROTOCOL_VERSION = '2024-11-05';

function rpcResult(id: any, result: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, result };
}
function rpcError(id: any, code: number, message: string, data?: unknown) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message, data } };
}

function buildSecretsResolver(): SecretsResolver {
  // MVP:secrets 表未实现,改为从环境变量读取(NV_SKILL_<KEY>)。
  return {
    async get(key: string): Promise<string | undefined> {
      const envKey = `NV_SKILL_${key.toUpperCase()}`;
      return process.env[envKey] ?? process.env[key];
    },
  };
}

function makeContext(
  session: { sid: string; tid: string },
  agentAlias: string,
  skill: SessionAgentSkill,
  signal: AbortSignal,
): ExecutionContext {
  return {
    tenantId: session.tid,
    sessionId: session.sid,
    agentAlias,
    skillId: skill.skillId,
    binding: skill.binding ?? undefined,
    secrets: buildSecretsResolver(),
    logger: {
      debug: (o, m) => logger.debug(o, m),
      info:  (o, m) => logger.info(o, m),
      warn:  (o, m) => logger.warn(o, m),
      error: (o, m) => logger.error(o, m),
    },
    signal,
  };
}

/** Zod schema → JSON Schema(粗略;MVP 用 type:object 即可让 LLM 调) */
function inputSchemaOf(def: SkillDefinition | undefined): unknown {
  if (!def) return { type: 'object' };
  const z = def.input as any;
  // 简单提取 ZodObject 的 shape
  try {
    const shape = z?._def?.shape?.();
    if (shape && typeof shape === 'object') {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [k, v] of Object.entries(shape)) {
        const t = (v as any)?._def?.typeName;
        let jt = 'string';
        if (t === 'ZodNumber') jt = 'number';
        else if (t === 'ZodBoolean') jt = 'boolean';
        else if (t === 'ZodArray') jt = 'array';
        else if (t === 'ZodObject') jt = 'object';
        properties[k] = { type: jt };
        if (!(v as any).isOptional?.()) required.push(k);
      }
      return { type: 'object', properties, required };
    }
  } catch { /* ignore */ }
  return { type: 'object' };
}

export function registerMcpRoutes(app: FastifyInstance<any, any, any, any, any>) {
  app.post('/mcp/:agentAlias', async (req, reply) => {
    const auth = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    let session: { sid: string; tid: string };
    try {
      session = await verifySessionToken(auth);
    } catch {
      return reply.code(401).send({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'unauthorized' } });
    }

    const { agentAlias } = req.params as { agentAlias: string };
    const rpc = (req.body ?? {}) as JsonRpcReq;
    const id = rpc.id ?? null;

    const skills = await loadSessionAgentSkills(session.sid, agentAlias);
    if (skills === null) {
      return reply.send(rpcError(id, -32004, 'agent not found in session'));
    }

    switch (rpc.method) {
      case 'initialize': {
        return reply.send(rpcResult(id, {
          protocolVersion: PROTOCOL_VERSION,
          serverInfo: { name: `platform-skills-${agentAlias}`, version: '1.0' },
          capabilities: { tools: {} },
        }));
      }

      case 'tools/list': {
        const tools = skills.map(s => {
          const handler = s.manifest.invocation.handler;
          const def = handler ? getHandler(handler) : undefined;
          return {
            name: s.name,
            description: s.description ?? def?.description ?? '',
            inputSchema: inputSchemaOf(def),
          };
        });
        return reply.send(rpcResult(id, { tools }));
      }

      case 'tools/call': {
        const params = (rpc.params ?? {}) as { name?: string; arguments?: unknown };
        const name = params.name;
        if (!name) return reply.send(rpcError(id, -32602, 'missing tool name'));

        const skill = skills.find(s => s.name === name);
        if (!skill) {
          return reply.send(rpcError(id, -32601, `tool not allowed for agent ${agentAlias}: ${name}`));
        }

        const handlerName = skill.manifest.invocation.handler;
        const def = handlerName ? getHandler(handlerName) : undefined;
        if (!def) {
          return reply.send(rpcError(id, -32603, `skill handler not registered: ${handlerName}`));
        }

        const startedAt = Date.now();
        const ac = new AbortController();
        req.raw.on('close', () => ac.abort());
        const ctx = makeContext({ sid: session.sid, tid: session.tid }, agentAlias, skill, ac.signal);

        try {
          const parsed = def.input.parse(params.arguments ?? {});
          const out = await def.invoke({ input: parsed, ctx });
          const durationMs = Date.now() - startedAt;
          await traceService.recordToolCall({
            sessionId: session.sid,
            agentAlias,
            skillId: skill.skillId,
            toolName: name,
            input: parsed,
            output: out,
            status: 'ok',
            durationMs,
          });
          return reply.send(rpcResult(id, {
            content: [{ type: 'text', text: JSON.stringify(out) }],
            isError: false,
          }));
        } catch (err: any) {
          const durationMs = Date.now() - startedAt;
          const message = err?.message ?? String(err);
          await traceService.recordToolCall({
            sessionId: session.sid,
            agentAlias,
            skillId: skill.skillId,
            toolName: name,
            input: params.arguments,
            output: { error: message },
            status: 'error',
            durationMs,
          });
          return reply.send(rpcResult(id, {
            content: [{ type: 'text', text: `error: ${message}` }],
            isError: true,
          }));
        }
      }

      case 'notifications/initialized':
      case 'notifications/cancelled':
        // 通知类无 id;直接返回空
        return reply.code(204).send();

      default:
        return reply.send(rpcError(id, -32601, `method not found: ${rpc.method ?? 'unknown'}`));
    }
  });
}
