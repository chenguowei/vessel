/**
 * 内置 Skill: web-search
 *
 * MVP 实现:不调真实搜索 API(否则需要每个用户配 key),返回 echo + 提示。
 * 真实 API 集成由 SEARCH_API_KEY 环境变量驱动;若有 key 则调 Tavily 风格 API。
 */
import { z } from 'zod';
import { defineSkill } from '@newvessel/skill-sdk';

export const webSearch = defineSkill({
  id: 'web-search',
  version: '1.0.0',
  description: '搜索 Web 并返回排序后的若干结果(标题 + URL + 摘要)。',
  prompts: {
    invocation: '当用户提到当前事件、最新信息、需要事实验证时使用。',
  },
  input: z.object({
    query: z.string().min(1).max(500),
    top_k: z.number().int().positive().max(20).default(5),
  }),
  output: z.object({
    results: z.array(z.object({
      title: z.string(),
      url: z.string(),
      snippet: z.string(),
    })),
    note: z.string().optional(),
  }),
  async invoke({ input, ctx }) {
    const apiKey = (await ctx.secrets.get('SEARCH_API_KEY')) ?? process.env.SEARCH_API_KEY;
    if (!apiKey) {
      return {
        results: [],
        note: `web-search 没有配置 SEARCH_API_KEY,返回空结果。query="${input.query}"`,
      };
    }
    // Tavily-like example;真实集成按所选服务调整
    try {
      const r = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          api_key: apiKey,
          query: input.query,
          max_results: input.top_k,
          search_depth: 'basic',
        }),
        signal: ctx.signal,
      });
      if (!r.ok) throw new Error(`search api ${r.status}`);
      const data: any = await r.json();
      return {
        results: (data.results ?? []).slice(0, input.top_k).map((it: any) => ({
          title: String(it.title ?? ''),
          url: String(it.url ?? ''),
          snippet: String(it.content ?? it.snippet ?? ''),
        })),
      };
    } catch (err) {
      return {
        results: [],
        note: `search failed: ${(err as Error).message}`,
      };
    }
  },
});
