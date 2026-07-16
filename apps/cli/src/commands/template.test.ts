import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import type { LegalPluginSlug } from "@agent-space/domain";
import {
  extractFit,
  extractSectionBody,
  extractTraits,
  hasAgentFrontmatter,
  parseAgentMarkdownToInput,
  parsePluginJson,
  parsePluginSkillMarkdownToInput,
  parseReviewAction,
  scanPluginDirectory,
  splitFrontmatter,
  type PluginSkillCandidate,
  type TemplateCandidate,
} from "./template.ts";

// 构造一份覆盖"身份/角色""适用场景""核心使命"三段的 Markdown 夹具。
// 适用场景用纯文本行（无 bullet），便于断言 extractFit 的精确拼接结果。
const SAMPLE_WITH_SECTIONS = `---
name: 财务分析师
description: 专业财务分析师，精通财务建模。
emoji: 📈
---

# 财务分析师

你是财务分析师。

## 身份与角色

- **角色**：资深财务分析专家
- 每个模型都是对现实的简化

## 适用场景

投资决策支持
预算与预测
估值建模

## 核心使命

将原始财务数据转化为战略智能。
`;

test("splitFrontmatter: 解析 frontmatter 键值与正文", () => {
  const { frontmatter, body } = splitFrontmatter(SAMPLE_WITH_SECTIONS);
  assert.equal(frontmatter.name, "财务分析师");
  assert.equal(frontmatter.description, "专业财务分析师，精通财务建模。");
  assert.equal(frontmatter.emoji, "📈");
  assert.ok(body.includes("# 财务分析师"));
  assert.ok(!body.startsWith("---"));
});

test("splitFrontmatter: 无 frontmatter 时返回空对象与原文", () => {
  const content = "# 仅标题\n\n正文";
  const { frontmatter, body } = splitFrontmatter(content);
  assert.deepEqual(frontmatter, {});
  assert.equal(body, content);
});

test("hasAgentFrontmatter: 含 name 字段返回 true", () => {
  assert.equal(hasAgentFrontmatter(SAMPLE_WITH_SECTIONS), true);
});

test("hasAgentFrontmatter: 无 name 字段返回 false", () => {
  const content = "---\ndescription: 无 name\n---\n\n正文";
  assert.equal(hasAgentFrontmatter(content), false);
});

test("extractSectionBody: 返回首个匹配关键词的 section 正文", () => {
  const body = splitFrontmatter(SAMPLE_WITH_SECTIONS).body;
  const mission = extractSectionBody(body, ["核心使命"]);
  assert.ok(mission.includes("将原始财务数据转化为战略智能"));
  assert.ok(!mission.includes("身份与角色"));
});

test("extractSectionBody: 无匹配 section 时返回空串", () => {
  const body = splitFrontmatter(SAMPLE_WITH_SECTIONS).body;
  assert.equal(extractSectionBody(body, ["不存在的关键词"]), "");
});

test("extractFit: 从适用场景 section 提取前 3 行并空格拼接", () => {
  const body = splitFrontmatter(SAMPLE_WITH_SECTIONS).body;
  const fit = extractFit(body);
  assert.equal(fit, "投资决策支持 预算与预测 估值建模");
});

test("extractFit: 无适用/场景 section 时返回空串", () => {
  const body = "# 标题\n\n## 核心使命\n\n内容";
  assert.equal(extractFit(body), "");
});

test("extractTraits: 含角色行时返回 category + 角色值", () => {
  const body = splitFrontmatter(SAMPLE_WITH_SECTIONS).body;
  const traits = extractTraits(body, "finance");
  assert.deepEqual(traits, ["finance", "资深财务分析专家"]);
});

test("extractTraits: 无角色行时仅返回 category", () => {
  const body = "# 标题\n\n## 身份与记忆\n\n- bullet 无角色行";
  const traits = extractTraits(body, "design");
  assert.deepEqual(traits, ["design"]);
});

test("parseAgentMarkdownToInput: id 加 agency 前缀，字段映射与回退正确", () => {
  const candidate: TemplateCandidate = {
    slug: "finance-financial-analyst",
    category: "finance",
    path: "/tmp/finance-financial-analyst.md",
    content: SAMPLE_WITH_SECTIONS,
  };
  const input = parseAgentMarkdownToInput(candidate, "ws-1");
  assert.equal(input.id, "agency:finance-financial-analyst");
  assert.equal(input.workspaceId, "ws-1");
  assert.equal(input.category, "finance");
  assert.equal(input.displayName, "财务分析师");
  assert.equal(input.defaultRemarkName, "财务分析师");
  assert.equal(input.defaultTitle, "财务分析师");
  assert.equal(input.defaultAgentName, "finance-financial-analyst");
  assert.equal(input.shortDescription, "专业财务分析师，精通财务建模。");
  assert.equal(input.summary, "专业财务分析师，精通财务建模。");
  assert.equal(input.fit, "投资决策支持 预算与预测 估值建模");
  assert.deepEqual(input.traits, ["finance", "资深财务分析专家"]);
  assert.equal(input.source, "agency-agents-zh");
  assert.equal(input.sourceSlug, "finance-financial-analyst");
  assert.equal(input.skillRecommendationsJson, "[]");
  assert.ok(input.instructions.includes("你是财务分析师"));
});

test("parseAgentMarkdownToInput: category 缺失时回退 frontmatter.category", () => {
  const content = "---\nname: 测试\ncategory: custom\n---\n\n# 测试\n\n正文";
  const candidate: TemplateCandidate = {
    slug: "test",
    category: "",
    path: "/tmp/test.md",
    content,
  };
  const input = parseAgentMarkdownToInput(candidate, undefined);
  assert.equal(input.category, "custom");
  assert.equal(input.workspaceId, undefined);
});

test("parseAgentMarkdownToInput: description 缺失时 summary 回退首段", () => {
  const content = "---\nname: 测试\n---\n\n# 测试\n\n这是首段正文。\n\n## 适用场景\n\n- 场景一";
  const candidate: TemplateCandidate = {
    slug: "test",
    category: "general",
    path: "/tmp/test.md",
    content,
  };
  const input = parseAgentMarkdownToInput(candidate, undefined);
  assert.equal(input.shortDescription, "");
  assert.equal(input.summary, "这是首段正文。");
});

// ─── TS-003 P0-3 plugin 解析 helper 单元测试 ─────────────────────────────────
//
// 重命名约束（handoff §3）：原始 frontmatter.original_source 字段不存，
// source/sourceSlug 已承载「template_review.origin」概念，编译期用 LegalPluginSlug
// 闭合避免漏字段。plugin id 命名空间 legal-plugin:<plugin>:<skill>。

// 一份覆盖 frontmatter + 「适用场景」+ 「角色与责任」段的 plugin skill md 夹具。
const SAMPLE_PLUGIN_SKILL_MD = `---
name: 合同审查
description: 自动审查中国法合同条款。
---

# 合同审查

你是合同审查助理。

## 适用场景

- 主合同审查
- 补充协议核验
- 风险条款提示

## 角色与责任

- **角色**：法律顾问
- 对合同条款逐一拆解
`;

// 一份合规的 plugin.json 夹具：plugin slug + 2 个 skill 索引。
const SAMPLE_PLUGIN_JSON_VALID = JSON.stringify({
  plugin: "commercial-legal",
  skills: [
    { slug: "contract-review", name: "合同审查" },
    { slug: "risk-flag", name: "风险条款标记" },
  ],
}, null, 2);

test("parsePluginSkillMarkdownToInput: id 走 legal-plugin 命名空间 + source/sourceSlug 正确", () => {
  const candidate: PluginSkillCandidate = {
    pluginSlug: "commercial-legal",
    skillSlug: "contract-review",
    path: "/tmp/contract-review.md",
    content: SAMPLE_PLUGIN_SKILL_MD,
  };
  const input = parsePluginSkillMarkdownToInput(candidate, "ws-1");
  assert.equal(input.id, "legal-plugin:commercial-legal:contract-review");
  assert.equal(input.workspaceId, "ws-1");
  assert.equal(input.category, "commercial-legal");
  assert.equal(input.displayName, "合同审查");
  assert.equal(input.defaultAgentName, "contract-review");
  assert.equal(input.shortDescription, "自动审查中国法合同条款。");
  assert.equal(input.source, "claude-for-legal:commercial-legal");
  assert.equal(input.sourceSlug, "commercial-legal:contract-review");
  assert.deepEqual(input.traits, ["commercial-legal", "法律顾问"]);
  assert.equal(input.skillRecommendationsJson, "[]");
  assert.ok(input.instructions.includes("你是合同审查助理"));
});

test("parsePluginSkillMarkdownToInput: description 缺失时 summary 回退首段", () => {
  const content = "---\nname: 风险标记\n---\n\n# 风险标记\n\n首段正文用于 summary 回退。\n";
  const candidate: PluginSkillCandidate = {
    pluginSlug: "commercial-legal",
    skillSlug: "risk-flag",
    path: "/tmp/risk-flag.md",
    content,
  };
  const input = parsePluginSkillMarkdownToInput(candidate, undefined);
  assert.equal(input.shortDescription, "");
  assert.equal(input.summary, "首段正文用于 summary 回退。");
  assert.equal(input.id, "legal-plugin:commercial-legal:risk-flag");
});

test("parsePluginJson: 合法 plugin.json 解析为 plugin + skills 数组", () => {
  const result = parsePluginJson(SAMPLE_PLUGIN_JSON_VALID);
  assert.ok(result, "合法 JSON 应返回非 null");
  assert.equal(result?.plugin, "commercial-legal");
  assert.equal(result?.skills.length, 2);
  assert.equal(result?.skills[0]?.slug, "contract-review");
  assert.equal(result?.skills[0]?.name, "合同审查");
});

test("parsePluginJson: 缺失 plugin 字段返回 null", () => {
  const result = parsePluginJson(JSON.stringify({
    skills: [{ slug: "x", name: "X" }],
  }));
  assert.equal(result, null);
});

test("parsePluginJson: 非法 JSON 返回 null", () => {
  const result = parsePluginJson('{ "plugin": "commercial-legal", skills: [ ');
  assert.equal(result, null);
});

test("scanPluginDirectory: 含 plugin.json + 同名 .md 的目录返回 candidates", () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-scan-"));
  try {
    writeFileSync(join(root, "plugin.json"), SAMPLE_PLUGIN_JSON_VALID);
    writeFileSync(join(root, "contract-review.md"), SAMPLE_PLUGIN_SKILL_MD);
    writeFileSync(join(root, "risk-flag.md"), SAMPLE_PLUGIN_SKILL_MD);

    const candidates = scanPluginDirectory(root);

    assert.equal(candidates.length, 2);
    const slugs = candidates.map((c) => c.skillSlug).sort();
    assert.deepEqual(slugs, ["contract-review", "risk-flag"]);
    for (const candidate of candidates) {
      assert.equal(candidate.pluginSlug, "commercial-legal");
      assert.ok(candidate.content.includes("# 合同审查"));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scanPluginDirectory: 缺 plugin.json 的目录返回空数组", () => {
  const root = mkdtempSync(join(tmpdir(), "plugin-no-json-"));
  try {
    writeFileSync(join(root, "contract-review.md"), SAMPLE_PLUGIN_SKILL_MD);
    const candidates = scanPluginDirectory(root);
    assert.deepEqual(candidates, []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// ─── TS-003 P0-1 review 子命令纯 helper 测试 ─────────────────────────────────
//
// parseReviewAction 只解析 args,不调 db,避免 CLI seam 单测依赖真 PG。
// runTemplatePluginReview 内部走 services.markTemplateReviewStatusSync,
// 该路径留给 CI docker postgres 验证 (与 TS-002 同样的 caveat 模式)。

test("parseReviewAction: approve 子命令解析 reviewer + id,notes 缺省为 undefined", () => {
  const result = parseReviewAction([
    "approve",
    "legal-plugin:commercial-legal:contract-review",
    "--reviewer",
    "王律师",
  ]);
  assert.ok(result, "approve 子命令应返回非 null");
  assert.equal(result.subcommand, "approve");
  assert.equal(result.id, "legal-plugin:commercial-legal:contract-review");
  assert.equal(result.reviewer, "王律师");
  assert.equal(result.notes, undefined);
});

test("parseReviewAction: flag 子命令解析 reviewer + notes,id 必填", () => {
  const result = parseReviewAction([
    "flag",
    "legal-plugin:litigation-legal:matter-intake",
    "--reviewer",
    "李律师",
    "--notes",
    "需复核第 3 条",
  ]);
  assert.ok(result, "flag 子命令应返回非 null");
  assert.equal(result.subcommand, "flag");
  assert.equal(result.id, "legal-plugin:litigation-legal:matter-intake");
  assert.equal(result.reviewer, "李律师");
  assert.equal(result.notes, "需复核第 3 条");
});

test("parseReviewAction: pending 子命令 reviewer 缺省,id 必填", () => {
  const result = parseReviewAction([
    "pending",
    "legal-plugin:commercial-legal:contract-review",
  ]);
  assert.ok(result, "pending 子命令应返回非 null");
  assert.equal(result.subcommand, "pending");
  assert.equal(result.id, "legal-plugin:commercial-legal:contract-review");
  assert.equal(result.reviewer, undefined);
  assert.equal(result.notes, undefined);
});

test("parseReviewAction: 缺子命令返回 null", () => {
  const result = parseReviewAction([]);
  assert.equal(result, null);
});

test("parseReviewAction: 非法子命令返回 null", () => {
  const result = parseReviewAction(["unknown", "id", "--reviewer", "x"]);
  assert.equal(result, null);
});

test("parseReviewAction: approve 缺 reviewer 返回 null(预留给 CLI 错误分支)", () => {
  const result = parseReviewAction(["approve", "legal-plugin:x:y"]);
  assert.equal(result, null);
});
