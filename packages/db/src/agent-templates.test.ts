// ─────────────────────────────────────────────────────────────────────────────
// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险：J3 ⚠️ Apache 2.0 attribution 缺失；强烈建议律所法务团队独立合规审查。
// 本测试文件为法律域 plugin 集成的 db 层单元测试（TS-001 PREFACTOR + TS-002）。
// 涉及的 source 字符串（"claude-for-legal:commercial-legal" 等）是 spec D-1 契约值，
// 见 docs/legal-plugin-integration-spec.md §「D-1 数据模型」。
// ─────────────────────────────────────────────────────────────────────────────

// 测试范围：
// - TS-001（已落地，4 case）：mapStoredAgentTemplateRecord 解析 review 4 字段的边界行为
// - TS-002（本次新增）：
//   1. schema 迁移断言：getPostgresSchemaStatements() 输出含 agent_template 4 列 ADD COLUMN IF NOT EXISTS
//      且 schema_version 已 bump 到 26
//   2. validateMarkReviewInput helper：markStoredAgentTemplateReviewSync 输入校验
//      （pending 必清空语义、flagged 必填 notes、status 必为合法值）
//
// 全链路 DB 测试（listStoredAgentTemplatesBySourceSync / markStoredAgentTemplateReviewSync 真接 PG）——
// 本地 TDD 阶段无 Docker Postgres，留给后续 ticket 跑 `docker compose up postgres` 后由 CI 覆盖。
// commit message 中显式标注此 caveat。

import assert from "node:assert/strict";
import test from "node:test";

import {
  mapStoredAgentTemplateRecord,
  validateMarkReviewInput,
} from "./agent-templates.ts";
import {
  POSTGRES_SCHEMA_VERSION,
  getPostgresSchemaStatements,
} from "./postgres-schema.ts";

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

// ─── TS-002 新增 ─────────────────────────────────────────────────────────────

// schema 迁移断言：schema_version 必须 bump 到 26（25 是 TS-001 阶段基线，
// TS-002 在此基础上加 4 列 + 一个 review_status 索引）。
test("postgres-schema schema_version 已 bump 到 26（TS-002 加列）", () => {
  assert.equal(POSTGRES_SCHEMA_VERSION, "26");
});

// schema 迁移断言：getPostgresSchemaStatements 输出含 agent_template 4 列
// ADD COLUMN IF NOT EXISTS，且使用项目风格的 TEXT/TIMESTAMPTZ/DEFAULT。
test("postgres-schema 含 agent_template 4 列 ADD COLUMN IF NOT EXISTS", () => {
  const statements = getPostgresSchemaStatements();
  const joined = statements.join("\n");

  // 4 列必须存在
  assert.match(
    joined,
    /ALTER TABLE agent_template[\s\S]*ADD COLUMN IF NOT EXISTS review_status/i,
    "缺少 review_status ADD COLUMN",
  );
  assert.match(
    joined,
    /ALTER TABLE agent_template[\s\S]*ADD COLUMN IF NOT EXISTS reviewed_by/i,
    "缺少 reviewed_by ADD COLUMN",
  );
  assert.match(
    joined,
    /ALTER TABLE agent_template[\s\S]*ADD COLUMN IF NOT EXISTS reviewed_at/i,
    "缺少 reviewed_at ADD COLUMN",
  );
  assert.match(
    joined,
    /ALTER TABLE agent_template[\s\S]*ADD COLUMN IF NOT EXISTS notes/i,
    "缺少 notes ADD COLUMN",
  );

  // review_status 默认值必须为 'pending'（spec D-4 契约），且 NOT NULL
  assert.match(
    joined,
    /ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'/i,
    "review_status 应为 TEXT NOT NULL DEFAULT 'pending'",
  );

  // reviewed_at 必须为 TIMESTAMPTZ（可空）
  assert.match(
    joined,
    /ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ/i,
    "reviewed_at 应为 TIMESTAMPTZ",
  );

  // notes 默认值必须为 ''（空串）
  assert.match(
    joined,
    /ADD COLUMN IF NOT EXISTS notes TEXT NOT NULL DEFAULT ''/i,
    "notes 应为 TEXT NOT NULL DEFAULT ''",
  );
});

// schema 迁移幂等：多次调用 getPostgresSchemaStatements() 必须返回相同内容，
// 保证 `applySchema` 重复执行不报错（与现有「CREATE TABLE IF NOT EXISTS」约定一致）。
test("postgres-schema 多次调用结果幂等", () => {
  const first = getPostgresSchemaStatements();
  const second = getPostgresSchemaStatements();
  assert.deepEqual(first, second);
});

// validateMarkReviewInput helper：status='approved' + reviewer + notes 可空 → 返回 pendingClear=false
test("validateMarkReviewInput approved 状态允许 notes 为空", () => {
  const result = validateMarkReviewInput({
    status: "approved",
    reviewer: "王律师",
    notes: undefined,
  });
  assert.equal(result.pendingClear, false);
});

// validateMarkReviewInput helper：status='approved' + 显式 notes → 返回 pendingClear=false
test("validateMarkReviewInput approved 状态允许 notes 写入", () => {
  const result = validateMarkReviewInput({
    status: "approved",
    reviewer: "王律师",
    notes: "复核通过",
  });
  assert.equal(result.pendingClear, false);
});

// validateMarkReviewInput helper：status='flagged' + notes 缺失 → 抛 'legal-plugin.review.notes_required'
test("validateMarkReviewInput flagged 状态 notes 缺失抛错", () => {
  assert.throws(
    () =>
      validateMarkReviewInput({
        status: "flagged",
        reviewer: "王律师",
        notes: undefined,
      }),
    /legal-plugin\.review\.notes_required/,
  );
});

// validateMarkReviewInput helper：status='flagged' + notes='' (空串) → 抛错（视为缺失）
test("validateMarkReviewInput flagged 状态 notes 为空串抛错", () => {
  assert.throws(
    () =>
      validateMarkReviewInput({
        status: "flagged",
        reviewer: "王律师",
        notes: "   ",
      }),
    /legal-plugin\.review\.notes_required/,
  );
});

// validateMarkReviewInput helper：status='pending' → 返回 pendingClear=true
// （spec D-2: pending 状态清空 reviewed_by / reviewed_at，db 函数按此语义执行 UPDATE）
test("validateMarkReviewInput pending 状态返回 pendingClear=true", () => {
  const result = validateMarkReviewInput({
    status: "pending",
    reviewer: "任意",
    notes: undefined,
  });
  assert.equal(result.pendingClear, true);
});

// validateMarkReviewInput helper：reviewer 为空 → 抛错（spec D-5 review 子命令 reviewer 必填）
test("validateMarkReviewInput reviewer 为空抛错", () => {
  assert.throws(
    () =>
      validateMarkReviewInput({
        status: "approved",
        reviewer: "",
        notes: undefined,
      }),
    /legal-plugin\.review\.reviewer_required/,
  );
});

// validateMarkReviewInput helper：非法 status → 抛错
test("validateMarkReviewInput 非法 status 抛错", () => {
  assert.throws(
    () =>
      // 故意用 any 绕过类型守卫，模拟外部污染入参
      validateMarkReviewInput({
        status: "unknown" as never,
        reviewer: "王律师",
        notes: undefined,
      }),
    /legal-plugin\.review\.invalid_status/,
  );
});