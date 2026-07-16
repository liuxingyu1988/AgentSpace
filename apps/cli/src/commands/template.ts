// 数字员工模板导入 CLI：从 agency-agents-zh 仓库的 Markdown 导入模板到 agent_template 表。
// 支持 --agent/--category/--all 多粒度选择，--dry-run 预览，--overwrite 覆盖已存在，--workspace 指定工作区。
// 字段提取采用规则（frontmatter + section header 正则），不依赖 LLM。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import {
  listAgentTemplatesForWorkspaceSync,
  markTemplateReviewStatusSync,
  resolveLegalPluginReviewStatus,
} from "@agent-space/services";
import {
  deleteStoredAgentTemplateSync,
  readStoredAgentTemplateSync,
  readWorkspaceSync,
  upsertStoredAgentTemplateSync,
  type LegalPluginReviewStatus,
  type UpsertStoredAgentTemplateInput,
} from "@agent-space/db";
import { getStringFlag, parseArgs } from "../lib/args.ts";
import { writeData, type OutputFormat } from "../lib/format.ts";

// 仓库根目录下非 agent 的 Markdown，导入时跳过。
const NON_AGENT_MD_SLUGS = new Set([
  "README",
  "README.zh-TW",
  "CONTRIBUTING",
  "LICENSE",
  "AGENT-LIST",
  "CATALOG",
  "UPSTREAM",
  "bug_report",
  "feature_request",
  "new_agent",
  "new-agent-request",
  "PULL_REQUEST_TEMPLATE",
]);

export function runTemplateCommand(
  subcommand: string | undefined,
  args: string[],
  format: OutputFormat,
): number {
  if (subcommand === "import") {
    return runTemplateImport(args, format);
  }
  if (subcommand === "list") {
    return runTemplateList(args, format);
  }
  if (subcommand === "remove") {
    return runTemplateRemove(args, format);
  }
  if (subcommand === "plugin") {
    return runTemplatePluginSubcommand(args, format);
  }
  console.error(
    "Usage: agent-space template <import|list|remove|plugin> ... [--json]\n" +
      "  template import --source <dir> [--agent slugs] [--category names] [--all] [--dry-run] [--overwrite] [--workspace <id|slug>] [--json]\n" +
      "  template list [--workspace <id|slug>] [--json]\n" +
      "  template remove <id> [--workspace <id|slug>] [--json]\n" +
      "  template plugin import --plugin-root <dir> [--workspace <id|slug>] [--dry-run] [--overwrite] [--json]",
  );
  return 1;
}

// `template plugin <sub>` 二级路由分发:P0-1 覆盖 import / review。
function runTemplatePluginSubcommand(args: string[], format: OutputFormat): number {
  const subcommand = args[0];
  if (subcommand === "import") {
    return runTemplatePluginImport(args.slice(1), format);
  }
  if (subcommand === "review") {
    return runTemplatePluginReview(args.slice(1), format);
  }
  console.error(
    "Usage: agent-space template plugin <import|review> ... [--json]\n" +
      "  template plugin import --plugin-root <dir> [--workspace <id|slug>] [--dry-run] [--overwrite] [--json]\n" +
      "  template plugin review <approve|flag|pending> <id> [--reviewer <name>] [--notes <text>] [--workspace <id|slug>] [--json]",
  );
  return 1;
}

// CLI:agent-space template plugin review <approve|flag|pending> <id> [...]
// approve/flag 子命令 --reviewer 必填;flag 子命令 --notes 必填(写入到 notes 列)。
// pending 子命令触发清空语义(spec D-2),让律师把已复核模板退回 pending。
// 错误协议由 db / services 层抛字符串前缀,CLI 此处仅冒泡并返非 0。
function runTemplatePluginReview(args: string[], format: OutputFormat): number {
  const action = parseReviewAction(args);
  if (!action) {
    console.error(
      "Usage: agent-space template plugin review <approve|flag|pending> <id> [--reviewer <name>] [--notes <text>] [--workspace <id|slug>] [--json]\n" +
        "  - approve/flag 子命令必须携带 --reviewer;flag 还必须携带 --notes。",
    );
    return 1;
  }
  const { positionals: _positionals, flags: extraFlags } = parseArgs(args);
  const workspaceId = resolveWorkspaceIdFlag(extraFlags);

  // CLI 子命令名(approve / flag / pending)与 LegalPluginReviewStatus(approved / flagged / pending)字面对齐。
  // action 字段(写回 JSON)与 status(写 db)在 CLI 端保留区分,避免 web 端耦合 CLI 子命令字面量。
  const actionLabel = action.subcommand;
  const status: LegalPluginReviewStatus =
    action.subcommand === "approve" ? "approved" :
    action.subcommand === "flag" ? "flagged" : "pending";
  const reviewer = action.reviewer ?? "";
  const notes = action.notes ?? "";

  try {
    const updated = markTemplateReviewStatusSync(
      action.id,
      { status, reviewer, notes },
      workspaceId,
    );
    writeData(format, {
      ok: true,
      id: action.id,
      action: actionLabel,
      record: summarizeReviewRecord(updated),
      notice: resolveLegalPluginReviewStatus(updated),
    });
    return 0;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    writeData(format, { ok: false, id: action.id, action: actionLabel, error: message });
    console.error(`template plugin review 失败:${message}`);
    return 1;
  }
}

// 把 StoredAgentTemplateRecord 压缩成 JSON 友好的 review 摘要(spec D-5 子命令输出用)。
function summarizeReviewRecord(record: {
  id: string;
  version: number;
  displayName: string;
  source: string;
  sourceSlug?: string;
  reviewStatus?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  notes?: string;
  updatedAt: string;
}) {
  return {
    id: record.id,
    displayName: record.displayName,
    source: record.source,
    sourceSlug: record.sourceSlug ?? null,
    reviewStatus: record.reviewStatus ?? "pending",
    reviewedBy: record.reviewedBy ?? null,
    reviewedAt: record.reviewedAt ?? null,
    notes: record.notes ?? null,
    updatedAt: record.updatedAt,
  };
}

function runTemplateList(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const workspaceId = resolveWorkspaceIdFlag(flags);
  const templates = listAgentTemplatesForWorkspaceSync(workspaceId);
  writeData(format, {
    ok: true,
    count: templates.length,
    templates: templates.map(toTemplateSummary),
  });
  return 0;
}

function runTemplateRemove(args: string[], format: OutputFormat): number {
  const parsed = parseArgs(args);
  const id = parsed.positionals[0]?.trim();
  if (!id) {
    console.error("Usage: agent-space template remove <id> [--workspace <id|slug>] [--json]");
    return 1;
  }
  const workspaceId = resolveWorkspaceIdFlag(parsed.flags);
  const deleted = deleteStoredAgentTemplateSync(id, workspaceId);
  if (!deleted) {
    writeData(format, { ok: false, id, deleted: false });
    return 1;
  }
  writeData(format, { ok: true, id, deleted: true });
  return 0;
}

export interface TemplateCandidate {
  slug: string;
  category: string;
  path: string;
  content: string;
}

interface ImportFilter {
  importAll: boolean;
  agentSlugs: string[];
  categories: string[];
}

function runTemplateImport(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const sourceDir = getStringFlag(flags, "source")?.trim();
  if (!sourceDir) {
    console.error(
      "Usage: agent-space template import --source <dir> [--agent slugs] [--category names] [--all] [--dry-run] [--overwrite] [--workspace <id|slug>] [--json]",
    );
    return 1;
  }

  const workspaceId = resolveWorkspaceIdFlag(flags);
  const dryRun = flags["dry-run"] === true;
  const overwrite = flags.overwrite === true;
  const filter: ImportFilter = {
    importAll: flags.all === true,
    agentSlugs: parseCommaList(getStringFlag(flags, "agent")),
    categories: parseCommaList(getStringFlag(flags, "category")),
  };

  if (!filter.importAll && filter.agentSlugs.length === 0 && filter.categories.length === 0) {
    console.error("Specify --all, --agent <slugs>, or --category <names> to select templates to import.");
    return 1;
  }

  const candidates = scanMarkdownFiles(sourceDir);
  const selected = candidates.filter((candidate) => matchesFilter(candidate, filter));

  if (selected.length === 0) {
    writeData(format, { ok: true, dryRun, source: sourceDir, total: 0, results: [] });
    return 0;
  }

  const results = selected.map((candidate) => importOne(candidate, workspaceId, dryRun, overwrite));

  writeData(format, {
    ok: true,
    dryRun,
    source: sourceDir,
    workspaceId: workspaceId ?? "(default)",
    total: selected.length,
    results,
  });
  return 0;
}

// 导入单个模板：解析 md -> 检查已存在 -> 决定跳过/预览/写入。
function importOne(
  candidate: TemplateCandidate,
  workspaceId: string | undefined,
  dryRun: boolean,
  overwrite: boolean,
) {
  const input = parseAgentMarkdownToInput(candidate, workspaceId);
  const existing = readStoredAgentTemplateSync(input.id, workspaceId);
  const base = {
    id: input.id,
    slug: candidate.slug,
    category: input.category,
    displayName: input.displayName,
  };

  if (existing && !overwrite) {
    return { ...base, action: "skipped" as const, reason: "exists (use --overwrite to replace)" };
  }
  if (dryRun) {
    return { ...base, action: existing ? ("would-overwrite" as const) : ("would-create" as const) };
  }
  upsertStoredAgentTemplateSync(input);
  return { ...base, action: existing ? ("overwritten" as const) : ("created" as const) };
}

// 扫描目录下所有 agent Markdown（父目录作 category，文件名去 .md 作 slug）。
function scanMarkdownFiles(rootDir: string): TemplateCandidate[] {
  const results: TemplateCandidate[] = [];
  walkDir(rootDir, results);
  return results;
}

function walkDir(dir: string, results: TemplateCandidate[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (name === ".git" || name === "node_modules" || name.startsWith(".")) {
      continue;
    }
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      walkDir(full, results);
    } else if (st.isFile() && extname(name).toLowerCase() === ".md") {
      const slug = basename(name, ".md");
      if (NON_AGENT_MD_SLUGS.has(slug)) {
        continue;
      }
      let content: string;
      try {
        content = readFileSync(full, "utf8");
      } catch {
        continue;
      }
      // 仅接受含 frontmatter 且 name 字段非空的 Markdown，过滤非 agent 文档。
      if (!hasAgentFrontmatter(content)) {
        continue;
      }
      const category = basename(dir);
      results.push({ slug, category, path: full, content });
    }
  }
}

function matchesFilter(candidate: TemplateCandidate, filter: ImportFilter): boolean {
  if (filter.importAll) {
    return true;
  }
  if (filter.agentSlugs.includes(candidate.slug)) {
    return true;
  }
  if (filter.categories.includes(candidate.category)) {
    return true;
  }
  return false;
}

function parseCommaList(value: string | undefined): string[] {
  if (!value) {
    return [];
  }
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

// 解析 --workspace flag：接受 id 或 slug，返回真实 workspace id；省略返回 undefined（默认工作区）。
function resolveWorkspaceIdFlag(flags: Record<string, string | boolean>): string | undefined {
  const ref = getStringFlag(flags, "workspace")?.trim();
  if (!ref) {
    return undefined;
  }
  const meta = readWorkspaceSync(ref);
  return meta ? meta.id : ref;
}

// 规则提取：frontmatter + body section header 正则，把 md 映射为入库 input。
export function parseAgentMarkdownToInput(
  candidate: TemplateCandidate,
  workspaceId: string | undefined,
): UpsertStoredAgentTemplateInput {
  const { frontmatter, body } = splitFrontmatter(candidate.content);
  const name = (frontmatter.name || candidate.slug).trim();
  const description = (frontmatter.description || "").trim();

  return {
    workspaceId,
    id: `agency:${candidate.slug}`,
    version: 1,
    category: candidate.category || (frontmatter.category || "general"),
    displayName: name,
    shortDescription: description,
    defaultAgentName: candidate.slug,
    defaultRemarkName: name,
    defaultTitle: name,
    summary: description || extractFirstParagraph(body) || name,
    fit: extractFit(body) || description,
    traits: extractTraits(body, candidate.category),
    instructions: body.trim(),
    skillRecommendationsJson: "[]",
    source: "agency-agents-zh",
    sourceSlug: candidate.slug,
  };
}

export function hasAgentFrontmatter(content: string): boolean {
  const { frontmatter } = splitFrontmatter(content);
  return Boolean(frontmatter.name && frontmatter.name.trim());
}

// 拆分 YAML frontmatter 与正文；frontmatter 用简易 key:value 解析（不引入 yaml 库）。
export function splitFrontmatter(content: string): { frontmatter: Record<string, string>; body: string } {
  const match = content.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: content };
  }
  const frontmatter: Record<string, string> = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    const idx = line.indexOf(":");
    if (idx <= 0) {
      continue;
    }
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    if (key) {
      frontmatter[key] = val;
    }
  }
  return { frontmatter, body: match[2] };
}

export function extractFirstParagraph(body: string): string {
  const paragraph = body
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith("|"));
  return paragraph ?? "";
}

// 提取"适用/适合/场景/Best for"section 内容作为 fit；找不到返回空串。
export function extractFit(body: string): string {
  const section = extractSectionBody(body, ["适用", "适合", "场景", "Best for", "use case", "Use case"]);
  if (!section) {
    return "";
  }
  return section
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(" ");
}

// 提取 traits：category + "身份/角色"section 中的"角色"行值；去重去空。
export function extractTraits(body: string, category: string): string[] {
  const traits = [category];
  const identity = extractSectionBody(body, ["身份", "角色", "使命"]);
  if (identity) {
    const roleMatch = identity.match(/\*\*角色\*\*\s*[：:]\s*(.+)/);
    if (roleMatch && roleMatch[1].trim()) {
      traits.push(roleMatch[1].trim());
    }
  }
  return Array.from(new Set(traits.filter(Boolean)));
}

// 按 markdown header 分割 body，返回首个 header 含任一关键词的 section 正文。
export function extractSectionBody(body: string, keywords: string[]): string {
  const sections: Array<{ header: string; lines: string[] }> = [];
  let current: { header: string; lines: string[] } | null = null;
  for (const line of body.split(/\r?\n/)) {
    if (/^#{1,3}\s+/.test(line)) {
      current = { header: line.replace(/^#{1,3}\s+/, "").trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  for (const section of sections) {
    if (keywords.some((kw) => section.header.includes(kw))) {
      return section.lines.join("\n").trim();
    }
  }
  return "";
}

// ─── TS-003 P0-1 法律域 review 子命令纯 helper ───────────────────────────────
//
// parseReviewAction 仅解析 CLI args,不调 db,便于 seam 单测覆盖边界。
// runTemplatePluginReview 在此基础上串通 services.markTemplateReviewStatusSync
// 完成 CLI 端的写入(走 services 已封装的 db 校验语义)。
//
// 错误协议(转嫁给 services / db 层):
//  - reviewer 缺失或空 → db 抛 legal-plugin.review.reviewer_required
//  - flagged 缺 notes → db 抛 legal-plugin.review.notes_required
//  - 模板 id 不存在 → db 抛 legal-plugin.review.not_found
// CLI 不重复校验,直接冒泡给上层 (process exit 非 0)。

// review 子命令的纯入参(经 parseArgs + flags 解构)。
export interface ParsedReviewAction {
  subcommand: "approve" | "flag" | "pending";
  id: string;
  reviewer?: string;
  notes?: string;
}

// 解析 `template plugin review <subcommand> <id> [--reviewer] [--notes]` 的 args。
// 子命令非 approve/flag/pending 或缺 id 或 approve/flag 缺 --reviewer 时返回 null(由调用方报错)。
export function parseReviewAction(args: string[]): ParsedReviewAction | null {
  const [sub, ...rest] = args;
  if (sub !== "approve" && sub !== "flag" && sub !== "pending") {
    return null;
  }
  const { positionals, flags } = parseArgs(rest);
  const id = positionals[0]?.trim();
  if (!id) {
    return null;
  }
  const reviewer = getStringFlag(flags, "reviewer")?.trim();
  const notes = getStringFlag(flags, "notes")?.trim();
  if ((sub === "approve" || sub === "flag") && !reviewer) {
    return null;
  }
  return {
    subcommand: sub,
    id,
    reviewer: reviewer || undefined,
    notes: notes || undefined,
  };
}
//
// 数据格式来源：律所 plugin 仓库根目录的 plugin.json + 同级 N 个 <skill>.md。
// plugin.json 形如：{ "plugin": "<LegalPluginSlug>", "skills": [{ "slug", "name" }] }。
// 重命名约束（handoff §3）：原始 frontmatter.original_source 不入库，
// source/sourceSlug 字段已承载 `template_review.origin` 概念。

import type { LegalPluginSlug } from "@agent-space/domain";

// 法律域 plugin 解析的单个 skill 候选（plugin 名 + skill 名 + md 内容）。
// 与 TemplateCandidate 区分：plugin 路径不要求走 agency 命名空间。
export interface PluginSkillCandidate {
  pluginSlug: LegalPluginSlug;
  skillSlug: string;
  path: string;
  content: string;
}

// 解析后的 plugin manifest：plugin slug + skill 列表。
export interface ParsedPluginManifest {
  plugin: LegalPluginSlug;
  skills: Array<{ slug: string; name: string }>;
}

// 容错构造：所有非法入参返回 null；不允许抛错阻断 CLI 扫描流程。
// 注意：plugin 字段值需要在 LegalPluginSlug 闭合白名单内（防止 plugin.json 被外部污染）。
const LEGAL_PLUGIN_SLUG_VALUES: readonly LegalPluginSlug[] = [
  "commercial-legal",
  "litigation-legal",
  "ai-governance-legal",
  "ip-legal",
  "privacy-legal",
];

function isLegalPluginSlug(value: unknown): value is LegalPluginSlug {
  return typeof value === "string" && (LEGAL_PLUGIN_SLUG_VALUES as readonly string[]).includes(value);
}

// 把 plugin skill md 解析为入库 UpsertStoredAgentTemplateInput。
// 与 parseAgentMarkdownToInput 同结构，但 id/source/sourceSlug 走 legal-plugin 命名空间。
export function parsePluginSkillMarkdownToInput(
  candidate: PluginSkillCandidate,
  workspaceId: string | undefined,
): UpsertStoredAgentTemplateInput {
  const { frontmatter, body } = splitFrontmatter(candidate.content);
  const name = (frontmatter.name || candidate.skillSlug).trim();
  const description = (frontmatter.description || "").trim();
  const pluginSource = `claude-for-legal:${candidate.pluginSlug}` as const;

  return {
    workspaceId,
    id: `legal-plugin:${candidate.pluginSlug}:${candidate.skillSlug}`,
    version: 1,
    category: candidate.pluginSlug,
    displayName: name,
    shortDescription: description,
    defaultAgentName: candidate.skillSlug,
    defaultRemarkName: name,
    defaultTitle: name,
    summary: description || extractFirstParagraph(body) || name,
    fit: extractFit(body) || description,
    traits: extractTraits(body, candidate.pluginSlug),
    instructions: body.trim(),
    skillRecommendationsJson: "[]",
    source: pluginSource,
    sourceSlug: `${candidate.pluginSlug}:${candidate.skillSlug}`,
  };
}

// 解析 plugin.json 内容；非法 JSON、缺字段、plugin 不在闭合白名单时一律返回 null。
// 单元测试稳定性 > 抛出：CLI 扫描一个非法 plugin.json 不能阻断其它 plugin。
export function parsePluginJson(content: string): ParsedPluginManifest | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (!isLegalPluginSlug(obj.plugin)) {
    return null;
  }
  if (!Array.isArray(obj.skills)) {
    return null;
  }
  const skills: Array<{ slug: string; name: string }> = [];
  for (const raw of obj.skills) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const skill = raw as Record<string, unknown>;
    const slug = typeof skill.slug === "string" ? skill.slug.trim() : "";
    const name = typeof skill.name === "string" ? skill.name.trim() : "";
    if (slug && name) {
      skills.push({ slug, name });
    }
  }
  return { plugin: obj.plugin, skills };
}

// 扫描 plugin 根目录：要求 plugin.json + 同级 N 个 <slug>.md。
// 找到 plugin.json 即锁定 pluginSlug；按其 skills 列表匹配同名 .md，缺则跳过该 skill。
// 返回扁平 candidates 列表，供 CLI 后续走 parsePluginSkillMarkdownToInput 入库。
export function scanPluginDirectory(rootDir: string): PluginSkillCandidate[] {
  const results: PluginSkillCandidate[] = [];
  let manifestContent: string | null = null;
  try {
    manifestContent = readFileSync(join(rootDir, "plugin.json"), "utf8");
  } catch {
    return results;
  }
  const manifest = parsePluginJson(manifestContent);
  if (!manifest) {
    return results;
  }

  let entries: string[] = [];
  try {
    entries = readdirSync(rootDir);
  } catch {
    return results;
  }
  for (const entry of entries) {
    if (extname(entry).toLowerCase() !== ".md") {
      continue;
    }
    const skillSlug = basename(entry, ".md");
    let content: string;
    try {
      content = readFileSync(join(rootDir, entry), "utf8");
    } catch {
      continue;
    }
    results.push({
      pluginSlug: manifest.plugin,
      skillSlug,
      path: join(rootDir, entry),
      content,
    });
  }

  // 仅保留 manifest.skills 列出的 skill（不在 manifest 里的 md 文件视为 README/CHANGELOG 等非模板文档）。
  const allowed = new Set(manifest.skills.map((skill) => skill.slug));
  return results.filter((candidate) => allowed.has(candidate.skillSlug));
}

// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险:J3 ⚠️ Apache 2.0 attribution 缺失;强烈建议律所法务团队独立合规审查。
// 本节为律所 plugin 导入 CLI 子命令(template plugin import),通过 plugin 根目录的
// plugin.json + skill md 完成入库。源字段 source = "claude-for-legal:<plugin>"
// 是 spec D-1 契约值,见 docs/legal-plugin-integration-spec.md §「D-1 数据模型」。

// 导入单个 plugin skill:解析 md -> 检查已存在 -> 决定跳过/预览/写入(对应 4 个 action)。
// 与 runTemplateImport 的 importOne 同结构,但 source 维度来源 plugin manifest 而非目录扫描。
function importOnePlugin(
  candidate: PluginSkillCandidate,
  workspaceId: string | undefined,
  dryRun: boolean,
  overwrite: boolean,
) {
  const input = parsePluginSkillMarkdownToInput(candidate, workspaceId);
  const existing = readStoredAgentTemplateSync(input.id, workspaceId);
  const base = {
    id: input.id,
    plugin: candidate.pluginSlug,
    skill: candidate.skillSlug,
    displayName: input.displayName,
  };

  if (existing && !overwrite) {
    return { ...base, action: "skipped" as const, reason: "exists (use --overwrite to replace)" };
  }
  if (dryRun) {
    return { ...base, action: existing ? ("would-overwrite" as const) : ("would-create" as const) };
  }
  upsertStoredAgentTemplateSync(input);
  return { ...base, action: existing ? ("overwritten" as const) : ("created" as const) };
}

// CLI:agent-space template plugin import --plugin-root <dir> [...]
// --plugin-root 指定 plugin 仓库根目录(内含 plugin.json + <skill>.md)
// --workspace 指定工作区 id/slug;省略走默认工作区
// --dry-run 仅扫描不入库;--overwrite 强制覆盖已存在记录
function runTemplatePluginImport(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const pluginRoot = getStringFlag(flags, "plugin-root")?.trim();
  if (!pluginRoot) {
    console.error(
      "Usage: agent-space template plugin import --plugin-root <dir> [--workspace <id|slug>] [--dry-run] [--overwrite] [--json]",
    );
    return 1;
  }
  const workspaceId = resolveWorkspaceIdFlag(flags);
  const dryRun = flags["dry-run"] === true;
  const overwrite = flags.overwrite === true;

  const candidates = scanPluginDirectory(pluginRoot);
  if (candidates.length === 0) {
    writeData(format, {
      ok: true,
      dryRun,
      pluginRoot,
      total: 0,
      results: [],
      notice: "未找到 plugin.json 或 manifest 列出任何 skill,导入列表为空(请确认 plugin 根目录结构)。",
    });
    return 0;
  }

  const results = candidates.map((candidate) => importOnePlugin(candidate, workspaceId, dryRun, overwrite));

  writeData(format, {
    ok: true,
    dryRun,
    pluginRoot,
    workspaceId: workspaceId ?? "(default)",
    total: candidates.length,
    results,
  });
  return 0;
}

function toTemplateSummary(template: {
  id: string;
  category: string;
  displayName: string;
  shortDescription: string;
  source?: string;
  sourceSlug?: string;
}) {
  return {
    id: template.id,
    category: template.category,
    displayName: template.displayName,
    shortDescription: template.shortDescription,
    source: template.source ?? "system",
    sourceSlug: template.sourceSlug ?? null,
  };
}
