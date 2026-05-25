/**
 * 内置 Skill: file-io
 * 读写 session 工作区文件(限定在 runtime-fs/<tenant>/<sid>/workspace 下)。
 */
import { z } from 'zod';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { defineSkill } from '@newvessel/skill-sdk';
import { sessionWorkspaceDir } from '../../session/manager.js';

export const fileIo = defineSkill({
  id: 'file-io',
  version: '1.0.0',
  description: '读写 session 工作区文件(workspace/ 内)。',
  prompts: { invocation: '需要在工作区持久化中间产物或读取已写入文件时使用。' },
  input: z.object({
    op: z.enum(['read', 'write']),
    path: z.string().min(1).max(500),
    content: z.string().optional(),
  }),
  output: z.object({
    ok: z.boolean(),
    bytes: z.number().optional(),
    content: z.string().optional(),
  }),
  async invoke({ input, ctx }) {
    const root = sessionWorkspaceDir(ctx.sessionId);
    const target = path.resolve(root, input.path);
    if (!target.startsWith(root + path.sep) && target !== root) {
      throw new Error(`path 越界: ${input.path}`);
    }

    if (input.op === 'write') {
      if (typeof input.content !== 'string') {
        throw new Error('write op 必须提供 content');
      }
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, input.content, 'utf8');
      return { ok: true, bytes: Buffer.byteLength(input.content, 'utf8') };
    }

    const buf = await readFile(target, 'utf8');
    return { ok: true, content: buf, bytes: Buffer.byteLength(buf, 'utf8') };
  },
});
