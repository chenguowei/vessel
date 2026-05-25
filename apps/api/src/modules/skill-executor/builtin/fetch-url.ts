/**
 * 内置 Skill: fetch-url
 * 抓取 URL,返回正文(粗清洗)+ 状态码。
 */
import { z } from 'zod';
import { defineSkill } from '@newvessel/skill-sdk';

export const fetchUrl = defineSkill({
  id: 'fetch-url',
  version: '1.0.0',
  description: '抓取指定 URL 并返回纯文本正文(简单去 HTML 标签)。',
  prompts: { invocation: '当用户给出 URL 或上一步搜索得到 URL,需要读取内容时使用。' },
  input: z.object({
    url: z.string().url(),
    max_chars: z.number().int().positive().max(50_000).default(8_000),
  }),
  output: z.object({
    status: z.number(),
    contentType: z.string(),
    text: z.string(),
    truncated: z.boolean(),
  }),
  async invoke({ input, ctx }) {
    const r = await fetch(input.url, { redirect: 'follow', signal: ctx.signal });
    const ct = r.headers.get('content-type') ?? '';
    let raw = await r.text();

    // 简单清洗:去 script/style + 标签
    if (/html/i.test(ct)) {
      raw = raw
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    }

    const max = input.max_chars ?? 8_000;
    const truncated = raw.length > max;
    const text = truncated ? raw.slice(0, max) : raw;

    return {
      status: r.status,
      contentType: ct,
      text,
      truncated,
    };
  },
});
