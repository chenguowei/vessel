/**
 * 内置 Skill 注册表(handler → SkillDefinition)。
 * Skill manifest 里的 invocation.handler(如 'builtin/web-search')唯一对应这里的一项。
 */
import type { SkillDefinition } from '@newvessel/skill-sdk';
import { webSearch } from './builtin/web-search.js';
import { fetchUrl } from './builtin/fetch-url.js';
import { fileIo } from './builtin/file-io.js';

// 用 any 是必要的:不同 skill 的 input/output schema 是异构的,Map 无法用具体泛型。
type AnyDef = SkillDefinition<any, any>;
const registry = new Map<string, AnyDef>();

export function registerHandler(handlerName: string, def: AnyDef) {
  if (registry.has(handlerName)) {
    throw new Error(`handler 已注册: ${handlerName}`);
  }
  registry.set(handlerName, def);
}

export function getHandler(handlerName: string): AnyDef | undefined {
  return registry.get(handlerName);
}

export function listHandlers(): string[] {
  return Array.from(registry.keys()).sort();
}

/** 启动时调一次,把 builtin/* 全部注册进去。 */
export function bootstrapBuiltinSkills() {
  registerHandler('builtin/web-search', webSearch);
  registerHandler('builtin/fetch-url', fetchUrl);
  registerHandler('builtin/file-io', fileIo);
}
