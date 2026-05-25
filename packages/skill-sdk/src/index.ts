import type { z } from 'zod';

export interface ExecutionContext {
  tenantId: string;
  sessionId: string;
  agentAlias: string;
  skillId: string;
  binding?: Record<string, unknown>;
  secrets: SecretsResolver;
  logger: Logger;
  signal: AbortSignal;
}

export interface SecretsResolver {
  get(key: string): Promise<string | undefined>;
}

export interface Logger {
  debug(obj: object, msg?: string): void;
  info(obj: object, msg?: string): void;
  warn(obj: object, msg?: string): void;
  error(obj: object, msg?: string): void;
}

export interface SkillDefinition<I = unknown, O = unknown> {
  id: string;
  version: string;
  description: string;
  input: z.ZodSchema<I>;
  output: z.ZodSchema<O>;
  prompts?: { invocation?: string };
  invoke: (params: { input: I; ctx: ExecutionContext }) => Promise<O>;
}

/** Skill 作者用这个工厂注册定义。 */
export function defineSkill<I, O>(
  def: SkillDefinition<I, O>,
): SkillDefinition<I, O> {
  return def;
}
