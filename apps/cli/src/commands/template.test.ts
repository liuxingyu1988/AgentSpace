import assert from "node:assert/strict";
import test from "node:test";

import {
  extractFit,
  extractSectionBody,
  extractTraits,
  hasAgentFrontmatter,
  parseAgentMarkdownToInput,
  splitFrontmatter,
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
