/**
 * Seed:1 个租户 + 1 admin + 3 个内置 Skill + 4 个 Agent + 1 个 App。
 * 跑前确保 users 表为空(seed 不重复跑;复跑请先删 DB 文件)。
 */
import { authService } from '../src/modules/auth/service.js';
import { skillService } from '../src/modules/skill/service.js';
import { agentService } from '../src/modules/agent/service.js';
import { appService } from '../src/modules/app/service.js';
import type { SkillManifest } from '@newvessel/shared';
import { DEFAULT_MEMBER_TOOLS, DEFAULT_ORCHESTRATOR_TOOLS } from '@newvessel/shared';

async function main() {
  const empty = await authService.usersTableEmpty();
  if (!empty) {
    console.error('refuse: DB 非空。先 rm data/newvessel.db 再 seed。');
    process.exit(1);
  }

  // 1. 租户 + admin
  const { tenantId } = await authService.bootstrap({
    tenantName: 'Demo',
    email: 'admin@example.com',
    password: 'demopwd1234',
  });
  console.log('tenant:', tenantId);

  // 2. 三个内置 Skill 的 manifest(对应 builtin handler)
  const mkManifest = (handler: string, desc: string, hint: string): SkillManifest => ({
    description: desc,
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    invocation: { type: 'node-fn', handler, timeout: '30s' },
    prompts: { invocation: hint },
  });

  const webSearch = await skillService.create(tenantId, {
    name: 'web_search',
    version: '1.0.0',
    category: 'research',
    description: '搜索 Web 并返回排序结果',
    visibility: 'tenant',
    manifest: mkManifest(
      'builtin/web-search',
      '搜索 Web 并返回排序结果',
      '当用户询问当前事件、事实需要 Web 验证或最新信息时使用。',
    ),
  });

  const fetchUrl = await skillService.create(tenantId, {
    name: 'fetch_url',
    version: '1.0.0',
    category: 'research',
    description: '抓取并清洗 URL 内容',
    visibility: 'tenant',
    manifest: mkManifest(
      'builtin/fetch-url',
      '抓取并清洗 URL 内容',
      '需要读取某个 URL 的内容时使用。',
    ),
  });

  const fileIo = await skillService.create(tenantId, {
    name: 'file_io',
    version: '1.0.0',
    category: 'data',
    description: '读写工作区文件',
    visibility: 'tenant',
    manifest: mkManifest(
      'builtin/file-io',
      '读写工作区文件',
      '需要在工作区持久化中间产物时使用。',
    ),
  });

  console.log('skills:', webSearch.id, fetchUrl.id, fileIo.id);

  // 3. 四个 Agent
  const supervisor = await agentService.create(tenantId, {
    name: 'supervisor',
    description: '团队主管,负责调度其他 subagent',
    model: 'claude-opus-4-7',
    systemPrompt: '你是团队主管。根据用户请求决定调用哪个下属 Agent,跟踪进度并在最后汇总产出。',
    allowedTools: DEFAULT_ORCHESTRATOR_TOOLS,    // ['Agent','Read','Write','TodoWrite']
    skills: [],
  });

  const researcher = await agentService.create(tenantId, {
    name: 'researcher',
    description: '调研、找 source、总结现状',
    model: 'claude-sonnet-4-6',
    systemPrompt: '你是研究员。任何事实声明必须给出引用;不确定时使用 web_search 验证。',
    allowedTools: ['Read', 'Write', 'Edit', 'WebFetch'],
    skills: [
      { skillId: webSearch.id, versionSpec: '1.0.0' },
      { skillId: fetchUrl.id,  versionSpec: '1.0.0' },
    ],
  });

  const architect = await agentService.create(tenantId, {
    name: 'architect',
    description: '设计方案、画 C4 图',
    model: 'claude-opus-4-7',
    systemPrompt: '你是资深架构师。重大决策必须配 ADR(MADR 模板);默认推荐 Modular Monolith 起点。',
    allowedTools: DEFAULT_MEMBER_TOOLS,           // ['Read','Write','Edit']
    skills: [
      { skillId: fileIo.id, versionSpec: '1.0.0' },
    ],
  });

  const reviewer = await agentService.create(tenantId, {
    name: 'reviewer',
    description: '终审 + 反馈',
    model: 'claude-sonnet-4-6',
    systemPrompt: '你是审稿人。检查方案是否覆盖关键风险、是否有可验证的成功标准。',
    allowedTools: ['Read'],                       // 审稿只读
    skills: [
      { skillId: fileIo.id, versionSpec: '1.0.0' },
    ],
  });

  console.log('agents:', supervisor.id, researcher.id, architect.id, reviewer.id);

  // 4. 一个 App
  const app = await appService.create(tenantId, {
    name: 'software_design_team',
    description: '大型软件架构设计团队',
    orchestrationKind: 'subagent',
    orchestrationRules: [
      '工作流程:',
      '1. researcher 收集背景',
      '2. architect 出方案',
      '3. reviewer 终审 — 通过则结束;不通过返回 step 2,带反馈,最多 3 轮',
    ].join('\n'),
    config: { maxTurns: 30, maxCostUsd: 5, timeoutSeconds: 1800 },
    agents: [
      { agentId: supervisor.id, alias: 'supervisor', isOrchestrator: true },
      { agentId: researcher.id, alias: 'researcher', isOrchestrator: false },
      { agentId: architect.id,  alias: 'architect',  isOrchestrator: false },
      { agentId: reviewer.id,   alias: 'reviewer',   isOrchestrator: false },
    ],
  });

  console.log('app:', app.id);
  console.log('---');
  console.log('登录账号: admin@example.com / demopwd1234');
}

main().catch((err) => {
  console.error('seed failed:', err);
  process.exit(1);
});
