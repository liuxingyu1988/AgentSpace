// 数字员工模板导入 CLI：从 agency-agents-zh 仓库的 Markdown 导入模板到 agent_template 表。
// 支持 --agent/--category/--all 多粒度选择，--dry-run 预览，--overwrite 覆盖已存在，--workspace 指定工作区。
// 字段提取采用规则（frontmatter + section header 正则），不依赖 LLM。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { listAgentTemplatesForWorkspaceSync } from "@agent-space/services";
import {
  deleteStoredAgentTemplateSync,
  readStoredAgentTemplateSync,
  readWorkspaceSync,
  upsertStoredAgentTemplateSync,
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
  console.error(
    "Usage: agent-space template <import|list|remove> ... [--json]\n" +
      "  template import --source <dir> [--agent slugs] [--category names] [--all] [--dry-run] [--overwrite] [--workspace <id|slug>] [--json]\n" +
      "  template list [--workspace <id|slug>] [--json]\n" +
      "  template remove <id> [--workspace <id|slug>] [--json]",
  );
  return 1;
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
