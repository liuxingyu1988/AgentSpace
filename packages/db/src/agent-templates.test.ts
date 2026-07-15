// ─────────────────────────────────────────────────────────────────────────────
// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险：J3 ⚠️ Apache 2.0 attribution 缺失；强烈建议律所法务团队独立合规审查。
// 本测试文件为法律域 plugin 集成的 db 层 mapper 单元测试（TS-001 PREFACTOR）。
// 涉及的 source 字符串（"claude-for-legal:commercial-legal" 等）是 spec D-1 契约值，
// 见 docs/legal-plugin-integration-spec.md §「D-1 数据模型」。
// ─────────────────────────────────────────────────────────────────────────────

// 测试 mapStoredAgentTemplateRecord 在 PREFACTOR TS-001 阶段对新增 4 个 review 字段的解析行为：
// - 旧数据（行中没有 reviewStatus / reviewedBy / reviewedAt / notes 4 个字段）→ 解析为 undefined
// - 新数据（行中包含上述 4 字段且类型正确）→ 原样解析（reviewedAt 字符串 / 其余字符串）
//
// 注意点：
// 1. 本测试是纯单元测试，不走 getDatabase() / SharedArrayBuffer worker 同步链路 ——
//    因为 mapStoredAgentTemplateRecord 是行映射函数，外部契约是「行对象 → StoredAgentTemplateRecord」。
//    全链路 DB 测试需要 Postgres，CI 时跑；本地 TDD 红→绿阶段只验契约。
// 2. schema 扩展与 SELECT 投影留给后续 TS-002，本测试不触碰写入路径。
// 3. 测试不依赖 Docker / Postgres；CI 上跑全链路（listStoredAgentTemplatesSync 路径）由后续 PR 覆盖。

import assert from "node:assert/strict";
import test from "node:test";

import { mapStoredAgentTemplateRecord } from "./agent-templates.ts";

// 构造一个完整的「旧数据」行（不带 review 4 字段），期望 mapper 返回 record 且 4 字段为 undefined。
test("mapStoredAgentTemplateRecord 旧数据行 review 4 字段为 undefined", () => {
  const oldRow: Record<string, unknown> = {
    workspaceId: "default",
    id: "agency:legacy-tax-advisor",
    version: 1,
    category: "finance",
    displayName: "Legacy Tax Advisor",
    shortDescription: "Old-style row without review fields",
    defaultAgentName: "legacy-tax-advisor",
    defaultRemarkName: "Legacy Tax Advisor",
    defaultTitle: "Tax Advisor",
    summary: "Legacy summary",
    fit: "Legacy fit",
    traitsJson: JSON.stringify(["finance", "legacy"]),
    instructions: "Instructions body",
    skillRecommendationsJson: JSON.stringify([]),
    source: "agency-agents-zh",
    sourceSlug: "legacy-tax-advisor",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const record = mapStoredAgentTemplateRecord(oldRow);
  assert.ok(record, "旧数据行应能解析为非 null");
  assert.equal(record?.id, "agency:legacy-tax-advisor");
  assert.equal(record?.source, "agency-agents-zh");

  // 关键断言：PREFACTOR 阶段 4 个 review 字段必须存在且为 undefined（旧数据）。
  assert.equal(record?.reviewStatus, undefined, "reviewStatus 应为 undefined");
  assert.equal(record?.reviewedBy, undefined, "reviewedBy 应为 undefined");
  assert.equal(record?.reviewedAt, undefined, "reviewedAt 应为 undefined");
  assert.equal(record?.notes, undefined, "notes 应为 undefined");
});

// 构造一个「完整数据」行（含 review 4 字段），期望 mapper 正确读取所有字段。
test("mapStoredAgentTemplateRecord 新数据行 review 4 字段被正确解析", () => {
  const newRow: Record<string, unknown> = {
    workspaceId: "default",
    id: "legal-plugin:commercial-legal:review",
    version: 1,
    category: "commercial",
    displayName: "合同审查 Skill",
    shortDescription: "翻译后的中国法合同审查",
    defaultAgentName: "commercial-legal-review",
    defaultRemarkName: "合同审查",
    defaultTitle: "Contract Reviewer",
    summary: "summary",
    fit: "fit",
    traitsJson: JSON.stringify(["commercial", "review"]),
    instructions: "instructions",
    skillRecommendationsJson: JSON.stringify([]),
    source: "claude-for-legal:commercial-legal",
    sourceSlug: "commercial-legal:review",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-02T00:00:00.000Z",
    reviewStatus: "approved",
    reviewedBy: "王律师",
    reviewedAt: "2026-01-02T12:00:00.000Z",
    notes: "复核通过",
  };

  const record = mapStoredAgentTemplateRecord(newRow);
  assert.ok(record, "完整数据行应能解析为非 null");
  assert.equal(record?.id, "legal-plugin:commercial-legal:review");
  assert.equal(record?.source, "claude-for-legal:commercial-legal");
  assert.equal(record?.reviewStatus, "approved");
  assert.equal(record?.reviewedBy, "王律师");
  assert.equal(record?.reviewedAt, "2026-01-02T12:00:00.000Z");
  assert.equal(record?.notes, "复核通过");
});

// reviewedAt 为 null 时（数据库 TIMESTAMPTZ NULL），应解析为 undefined（与「旧数据」一致）。
test("mapStoredAgentTemplateRecord reviewedAt 为 null 时解析为 undefined", () => {
  const row: Record<string, unknown> = {
    workspaceId: "default",
    id: "legal-plugin:litigation-legal:matter-intake",
    version: 1,
    category: "litigation",
    displayName: "诉讼立案",
    shortDescription: "诉讼立案 Skill",
    defaultAgentName: "litigation-matter-intake",
    defaultRemarkName: "诉讼立案",
    defaultTitle: "Litigation Intake",
    summary: "summary",
    fit: "fit",
    traitsJson: JSON.stringify(["litigation", "intake"]),
    instructions: "instructions",
    skillRecommendationsJson: JSON.stringify([]),
    source: "claude-for-legal:litigation-legal",
    sourceSlug: "litigation-legal:matter-intake",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    reviewStatus: "pending",
    reviewedBy: "",
    reviewedAt: null,
    notes: "",
  };

  const record = mapStoredAgentTemplateRecord(row);
  assert.ok(record, "reviewedAt=null 的行应能解析为非 null");
  assert.equal(record?.reviewStatus, "pending");
  assert.equal(record?.reviewedBy, "");
  assert.equal(record?.reviewedAt, undefined, "reviewedAt 为 null 应解析为 undefined");
  assert.equal(record?.notes, "");
});

// 类型守卫：review 4 字段类型错（数字 / 布尔）应丢弃该字段为 undefined，不抛错也不返回 null。
test("mapStoredAgentTemplateRecord review 字段类型错时安全降级为 undefined", () => {
  const row: Record<string, unknown> = {
    workspaceId: "default",
    id: "legal-plugin:commercial-legal:review",
    version: 1,
    category: "commercial",
    displayName: "合同审查 Skill",
    shortDescription: "翻译后的中国法合同审查",
    defaultAgentName: "commercial-legal-review",
    defaultRemarkName: "合同审查",
    defaultTitle: "Contract Reviewer",
    summary: "summary",
    fit: "fit",
    traitsJson: JSON.stringify(["commercial", "review"]),
    instructions: "instructions",
    skillRecommendationsJson: JSON.stringify([]),
    source: "claude-for-legal:commercial-legal",
    sourceSlug: "commercial-legal:review",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    // 故意写入类型错的字段（数据库正常不可能出现，这里模拟损坏行）：
    reviewStatus: 123, // 数字而非字符串
    reviewedBy: true, // 布尔而非字符串
    reviewedAt: false, // 布尔而非字符串
    notes: ["nope"], // 数组而非字符串
  };

  const record = mapStoredAgentTemplateRecord(row);
  assert.ok(record, "即使 review 字段类型错，行主体有效时仍应能解析");
  assert.equal(record?.reviewStatus, undefined);
  assert.equal(record?.reviewedBy, undefined);
  assert.equal(record?.reviewedAt, undefined);
  assert.equal(record?.notes, undefined);
});