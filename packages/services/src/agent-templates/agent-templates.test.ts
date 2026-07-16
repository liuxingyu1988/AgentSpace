// ─── 服务层单元测试(TS-003 P0-1 review + notice helper)─────────────────────
//
// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险：J3 ⚠️ Apache 2.0 attribution 缺失；强烈建议律所法务团队独立合规审查。
//
// 本测试聚焦 services 层与 db 层解耦的「纯函数」分支：
//  - resolveLegalPluginReviewStatus(record)：根据 reviewStatus 返回 {status, notice}，
//    notice 字符串锁死 spec D-8 三种字面量，UI / CLI 复用同一套提示语。
//
// 与 db 强耦合的 markTemplateReviewStatusSync / listPendingReviewTemplatesSync 走 db seam
// 验证（packages/db/src/agent-templates.test.ts），不再重复。

import assert from "node:assert/strict";
import test from "node:test";

import {
  resolveLegalPluginReviewStatus,
} from "./agent-templates.ts";
import type { StoredAgentTemplateRecord } from "@agent-space/db";

function makeRecord(
  reviewStatus: "pending" | "approved" | "flagged",
  notes: string | undefined = undefined,
  reviewedBy: string | undefined = undefined,
  reviewedAt: string | undefined = undefined,
): StoredAgentTemplateRecord {
  return {
    workspaceId: "default",
    id: "legal-plugin:commercial-legal:contract-review",
    version: 1,
    category: "commercial-legal",
    displayName: "合同审查",
    shortDescription: "自动审查中国法合同条款。",
    defaultAgentName: "contract-review",
    defaultRemarkName: "合同审查",
    defaultTitle: "Contract Reviewer",
    summary: "summary",
    fit: "fit",
    traits: ["commercial-legal"],
    instructions: "instructions",
    skillRecommendationsJson: "[]",
    source: "claude-for-legal:commercial-legal",
    sourceSlug: "commercial-legal:contract-review",
    reviewStatus,
    reviewedBy,
    reviewedAt,
    notes,
    createdAt: "2026-07-01T00:00:00.000Z",
    updatedAt: "2026-07-02T00:00:00.000Z",
  };
}

test("resolveLegalPluginReviewStatus: approved 状态返回 spec D-8 通过语", () => {
  const result = resolveLegalPluginReviewStatus(
    makeRecord("approved", undefined, "王律师", "2026-07-02T12:00:00.000Z"),
  );
  assert.equal(result.status, "approved");
  assert.equal(result.notice, "该模板已经律师复核通过，可放心使用。");
});

test("resolveLegalPluginReviewStatus: flagged 状态返回 spec D-8 疑点语", () => {
  const result = resolveLegalPluginReviewStatus(
    makeRecord("flagged", "需复核第 3 条", "王律师", "2026-07-02T12:00:00.000Z"),
  );
  assert.equal(result.status, "flagged");
  assert.equal(result.notice, "该模板有律师标记的疑点，请查看复核备注后再使用。");
});

test("resolveLegalPluginReviewStatus: pending 状态返回 spec D-8 待审语", () => {
  const result = resolveLegalPluginReviewStatus(makeRecord("pending"));
  assert.equal(result.status, "pending");
  assert.equal(result.notice, "该模板尚待律师复核，仅作预览，请勿用于正式任务。");
});
