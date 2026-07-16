// 数字员工模板的 PostgreSQL 持久化访问（agent_template 表）。
// 从 agency-agents-zh / legal-plugin 导入的模板入库后通过此处增删查；
// 与 domain 层 SystemAgentTemplatePreset 对齐，供 services 层合并为统一模板列表。
//
// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险：J3 ⚠️ Apache 2.0 attribution 缺失；强烈建议律所法务团队独立合规审查。
// 本文件涉及法律域 plugin 集成：
//  - TS-001 PREFACTOR：domain source 联合类型 + review 4 字段类型扩展，不动 SQL / schema
//  - TS-002：D-3 db 函数（listStoredAgentTemplatesBySourceSync /
//            markStoredAgentTemplateReviewSync）+ D-4 schema 列迁移落地；
//    SELECT 投影同步加入 review 4 列以便上层消费 review 状态。
// helper validateMarkReviewInput 给 db / CLI / services 共享复用，
// 错误前缀严格走 spec N-7：`legal-plugin.review.*`。
import type { AgentTemplateSource } from "@agent-space/domain";
import { DEFAULT_WORKSPACE_ID, getDatabase, withTransaction } from "./database.ts";
import {
  isLegalPluginReviewStatus,
  type LegalPluginReviewStatus,
  type StoredAgentTemplateRecord,
} from "./types.ts";

const DEFAULT_AGENT_TEMPLATE_SOURCE = "agency-agents-zh";

// upsert 入参：与 StoredAgentTemplateRecord 对齐，但 workspaceId/时间戳/source 可省略走默认值。
export interface UpsertStoredAgentTemplateInput {
  workspaceId?: string;
  id: string;
  version: number;
  category: string;
  displayName: string;
  shortDescription: string;
  defaultAgentName: string;
  defaultRemarkName: string;
  defaultTitle: string;
  summary: string;
  fit: string;
  traits: string[];
  instructions: string;
  skillRecommendationsJson: string;
  source?: string;
  sourceSlug?: string;
  createdAt?: string;
  updatedAt?: string;
}

// 列出指定工作区下的全部导入模板，按显示名排序。
export function listStoredAgentTemplatesSync(
  workspaceId = DEFAULT_WORKSPACE_ID,
): StoredAgentTemplateRecord[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT
        workspace_id AS workspaceId,
        id,
        version,
        category,
        display_name AS displayName,
        short_description AS shortDescription,
        default_agent_name AS defaultAgentName,
        default_remark_name AS defaultRemarkName,
        default_title AS defaultTitle,
        summary,
        fit,
        traits_json AS traitsJson,
        instructions,
        skill_recommendations_json AS skillRecommendationsJson,
        source,
        source_slug AS sourceSlug,
        review_status AS reviewStatus,
        reviewed_by AS reviewedBy,
        reviewed_at AS reviewedAt,
        notes,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM agent_template
      WHERE workspace_id = ?
      ORDER BY LOWER(display_name) ASC, id ASC`,
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  return rows
    .map((row) => mapStoredAgentTemplateRecord(row))
    .filter((row): row is StoredAgentTemplateRecord => row !== null);
}

// 按 id 读取单个导入模板；不存在返回 null。
export function readStoredAgentTemplateSync(
  id: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): StoredAgentTemplateRecord | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `SELECT
        workspace_id AS workspaceId,
        id,
        version,
        category,
        display_name AS displayName,
        short_description AS shortDescription,
        default_agent_name AS defaultAgentName,
        default_remark_name AS defaultRemarkName,
        default_title AS defaultTitle,
        summary,
        fit,
        traits_json AS traitsJson,
        instructions,
        skill_recommendations_json AS skillRecommendationsJson,
        source,
        source_slug AS sourceSlug,
        review_status AS reviewStatus,
        reviewed_by AS reviewedBy,
        reviewed_at AS reviewedAt,
        notes,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM agent_template
      WHERE workspace_id = ? AND id = ?`,
    )
    .get(workspaceId, id) as Record<string, unknown> | undefined;

  return row ? mapStoredAgentTemplateRecord(row) : null;
}

// 按 source 列出指定工作区下的导入模板（TS-002 D-3 新增）。
// 典型用途：CLI `template list --source claude-for-legal:commercial-legal` 或
// web 律所模板管理页按 plugin 分组列出。
// workspaceId 缺省走 DEFAULT_WORKSPACE_ID（与既有 listStoredAgentTemplatesSync 保持一致）。
export function listStoredAgentTemplatesBySourceSync(
  source: AgentTemplateSource,
  workspaceId = DEFAULT_WORKSPACE_ID,
): StoredAgentTemplateRecord[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT
        workspace_id AS workspaceId,
        id,
        version,
        category,
        display_name AS displayName,
        short_description AS shortDescription,
        default_agent_name AS defaultAgentName,
        default_remark_name AS defaultRemarkName,
        default_title AS defaultTitle,
        summary,
        fit,
        traits_json AS traitsJson,
        instructions,
        skill_recommendations_json AS skillRecommendationsJson,
        source,
        source_slug AS sourceSlug,
        review_status AS reviewStatus,
        reviewed_by AS reviewedBy,
        reviewed_at AS reviewedAt,
        notes,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM agent_template
      WHERE workspace_id = ? AND source = ?
      ORDER BY LOWER(display_name) ASC, id ASC`,
    )
    .all(workspaceId, source) as Array<Record<string, unknown>>;

  return rows
    .map((row) => mapStoredAgentTemplateRecord(row))
    .filter((row): row is StoredAgentTemplateRecord => row !== null);
}

// 新增或覆盖模板（按 workspace_id + id 复合主键 upsert）。
// 冲突时保留原 created_at，刷新 updated_at 与全部业务字段。
export function upsertStoredAgentTemplateSync(
  input: UpsertStoredAgentTemplateInput,
): StoredAgentTemplateRecord {
  const db = getDatabase();
  const workspaceId = input.workspaceId ?? DEFAULT_WORKSPACE_ID;
  const now = new Date().toISOString();
  const createdAt = input.createdAt ?? now;
  const updatedAt = input.updatedAt ?? now;
  const source = input.source?.trim() || DEFAULT_AGENT_TEMPLATE_SOURCE;

  withTransaction(db, () => {
    db.prepare(
      `INSERT INTO agent_template (
        workspace_id,
        id,
        version,
        category,
        display_name,
        short_description,
        default_agent_name,
        default_remark_name,
        default_title,
        summary,
        fit,
        traits_json,
        instructions,
        skill_recommendations_json,
        source,
        source_slug,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb, ?, ?::jsonb, ?, ?, ?, ?)
      ON CONFLICT (workspace_id, id) DO UPDATE SET
        version = EXCLUDED.version,
        category = EXCLUDED.category,
        display_name = EXCLUDED.display_name,
        short_description = EXCLUDED.short_description,
        default_agent_name = EXCLUDED.default_agent_name,
        default_remark_name = EXCLUDED.default_remark_name,
        default_title = EXCLUDED.default_title,
        summary = EXCLUDED.summary,
        fit = EXCLUDED.fit,
        traits_json = EXCLUDED.traits_json,
        instructions = EXCLUDED.instructions,
        skill_recommendations_json = EXCLUDED.skill_recommendations_json,
        source = EXCLUDED.source,
        source_slug = EXCLUDED.source_slug,
        updated_at = EXCLUDED.updated_at`,
    ).run(
      workspaceId,
      input.id,
      input.version,
      input.category,
      input.displayName,
      input.shortDescription,
      input.defaultAgentName,
      input.defaultRemarkName,
      input.defaultTitle,
      input.summary,
      input.fit,
      JSON.stringify(input.traits),
      input.instructions,
      input.skillRecommendationsJson,
      source,
      input.sourceSlug ?? null,
      createdAt,
      updatedAt,
    );
  });

  const stored = readStoredAgentTemplateSync(input.id, workspaceId);
  if (!stored) {
    throw new Error(`Failed to persist agent template "${input.id}".`);
  }
  return stored;
}

// 按 id 删除导入模板；返回是否实际删除了行。
export function deleteStoredAgentTemplateSync(
  id: string,
  workspaceId = DEFAULT_WORKSPACE_ID,
): boolean {
  const db = getDatabase();
  const result = db
    .prepare(
      `DELETE FROM agent_template
       WHERE workspace_id = ? AND id = ?`,
    )
    .run(workspaceId, id);
  return result.changes > 0;
}

// 将数据库行映射为 StoredAgentTemplateRecord；字段缺失时返回 null 丢弃脏行。
//
// PREFACTOR TS-001 扩展：
//  - review 4 字段（reviewStatus / reviewedBy / reviewedAt / notes）一律以 optional 形式读取；
//  - 行缺失或类型错时安全降级为 undefined（旧数据 / 损坏行不抛错）；
//  - reviewStatus 用 isLegalPluginReviewStatus 守卫，未通过则 undefined。
// 导出此函数仅为单元测试；运行时调用方是同文件内 listStoredAgentTemplatesSync / readStoredAgentTemplateSync。
export function mapStoredAgentTemplateRecord(value: Record<string, unknown>): StoredAgentTemplateRecord | null {
  if (
    typeof value.workspaceId !== "string" ||
    typeof value.id !== "string" ||
    typeof value.category !== "string" ||
    typeof value.displayName !== "string" ||
    typeof value.shortDescription !== "string" ||
    typeof value.defaultAgentName !== "string" ||
    typeof value.defaultRemarkName !== "string" ||
    typeof value.defaultTitle !== "string" ||
    typeof value.summary !== "string" ||
    typeof value.fit !== "string" ||
    typeof value.traitsJson !== "string" ||
    typeof value.instructions !== "string" ||
    typeof value.skillRecommendationsJson !== "string" ||
    typeof value.source !== "string" ||
    typeof value.createdAt !== "string" ||
    typeof value.updatedAt !== "string"
  ) {
    return null;
  }

  // version 为 INTEGER，pg 驱动通常返回 number，个别封装可能返回字符串，统一用 Number 兜底。
  const version = Number(value.version);
  if (!Number.isFinite(version)) {
    return null;
  }

  return {
    workspaceId: value.workspaceId,
    id: value.id,
    version,
    category: value.category,
    displayName: value.displayName,
    shortDescription: value.shortDescription,
    defaultAgentName: value.defaultAgentName,
    defaultRemarkName: value.defaultRemarkName,
    defaultTitle: value.defaultTitle,
    summary: value.summary,
    fit: value.fit,
    traits: parseStringArray(value.traitsJson),
    instructions: value.instructions,
    skillRecommendationsJson: value.skillRecommendationsJson,
    source: value.source,
    sourceSlug: typeof value.sourceSlug === "string" ? value.sourceSlug : undefined,
    reviewStatus: isLegalPluginReviewStatus(value.reviewStatus) ? value.reviewStatus : undefined,
    reviewedBy: typeof value.reviewedBy === "string" ? value.reviewedBy : undefined,
    reviewedAt: typeof value.reviewedAt === "string" ? value.reviewedAt : undefined,
    notes: typeof value.notes === "string" ? value.notes : undefined,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

// 解析 JSONB 字符串数组；非法 JSON 或非数组时返回空数组。
function parseStringArray(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is string => typeof item === "string");
  } catch {
    return [];
  }
}

// markStoredAgentTemplateReviewSync 的输入形状（TS-002 D-3 新增）。
// 抽出为命名 interface 让 validateMarkReviewInput / markStoredAgentTemplateReviewSync
// 共用同一组校验语义，方便 CLI 与 services 层未来复用。
export interface MarkAgentTemplateReviewInput {
  status: LegalPluginReviewStatus;
  reviewer: string;
  notes?: string;
}

// validateMarkReviewInput 的返回值：spec D-2 要求 pending 状态清空 reviewed_by /
// reviewed_at / notes，因此 helper 用 pendingClear 标志位指示 db 函数是否执行清空。
// normalizedNotes 已 trim，便于 db 函数直接落库。
export interface ValidatedMarkReviewInput {
  status: LegalPluginReviewStatus;
  reviewer: string;
  pendingClear: boolean;
  normalizedNotes: string;
}

// 校验 markStoredAgentTemplateReviewSync 入参：
//  - reviewer 必填且非空（spec D-5 review 子命令 reviewer 必填）
//  - status 必须为 LegalPluginReviewStatus 字面量（pending / approved / flagged）
//  - status='flagged' 时 notes 必填且 trim 后非空（spec D-2 flagged 必须配合 notes）
//  - 错误前缀严格走 spec N-7：`legal-plugin.review.*`
// 抽成独立 helper 让 db / CLI / services 共享同一套校验语义；
// 同时也是 RED 测试的稳定入口（不依赖 PG 可单测）。
export function validateMarkReviewInput(
  input: MarkAgentTemplateReviewInput,
): ValidatedMarkReviewInput {
  const reviewer = typeof input.reviewer === "string" ? input.reviewer.trim() : "";
  if (reviewer === "") {
    throw new Error("legal-plugin.review.reviewer_required");
  }

  if (!isLegalPluginReviewStatus(input.status)) {
    throw new Error("legal-plugin.review.invalid_status");
  }

  const status: LegalPluginReviewStatus = input.status;
  const rawNotes = typeof input.notes === "string" ? input.notes : "";
  const normalizedNotes = rawNotes.trim();

  if (status === "flagged" && normalizedNotes === "") {
    throw new Error("legal-plugin.review.notes_required");
  }

  return {
    status,
    reviewer,
    pendingClear: status === "pending",
    normalizedNotes,
  };
}

// 标记 agent_template 的法律域校审状态（TS-002 D-3 新增）。
// 语义：
//  - status='pending'：清空 reviewed_by / reviewed_at / notes，review_status 回退到 pending
//    （spec D-2 pending 必清空语义：让用户能撤销一次错误的 approved / flagged 标记）
//  - status='approved' / 'flagged'：写入 reviewed_by + reviewed_at + notes
//  - reviewer 与 flagged 的 notes 由 validateMarkReviewInput 统一校验
//  - 行不存在（id 不在工作区下）抛 `legal-plugin.review.not_found`
// 事务由 withTransaction 包；返回最新的 StoredAgentTemplateRecord 供调用方展示。
export function markStoredAgentTemplateReviewSync(
  id: string,
  input: MarkAgentTemplateReviewInput,
  workspaceId = DEFAULT_WORKSPACE_ID,
): StoredAgentTemplateRecord {
  const validated = validateMarkReviewInput(input);
  const db = getDatabase();

  withTransaction(db, () => {
    if (validated.pendingClear) {
      // pending 语义：清空 reviewed_by / reviewed_at / notes，review_status 回退到 pending
      db.prepare(
        `UPDATE agent_template
            SET review_status = 'pending',
                reviewed_by = '',
                reviewed_at = NULL,
                notes = '',
                updated_at = ?
          WHERE workspace_id = ? AND id = ?`,
      ).run(new Date().toISOString(), workspaceId, id);
    } else {
      // approved / flagged：写入完整三元组
      db.prepare(
        `UPDATE agent_template
            SET review_status = ?,
                reviewed_by = ?,
                reviewed_at = ?,
                notes = ?,
                updated_at = ?
          WHERE workspace_id = ? AND id = ?`,
      ).run(
        validated.status,
        validated.reviewer,
        new Date().toISOString(),
        validated.normalizedNotes,
        new Date().toISOString(),
        workspaceId,
        id,
      );
    }
  });

  // 重新读回最新行；不存在抛 not_found（spec N-7 错误前缀）
  const stored = readStoredAgentTemplateSync(id, workspaceId);
  if (!stored) {
    throw new Error("legal-plugin.review.not_found");
  }
  return stored;
}

// 列出工作区下「待校审」模板（spec N-7 TS-003 P0-2 新增）。
// 语义：review_status='pending' 且 reviewed_at IS NULL（schema 默认状态下皆满足）。
// 用途：律所模板管理页「待校审」列表 + 邮件提醒。
// 性能：WHERE 与 idx_agent_template_workspace_review_status 部分索引对齐
// （CREATE INDEX ... WHERE review_status = 'pending' AND reviewed_at IS NULL）。
// 排序：LOWER(display_name) ASC, id ASC；与既有 listStoredAgentTemplatesSync 一致。
// 全链路测试在 CI docker postgres 验证（参 TS-002 同样的 caveat，单测仅盖 helper）。
export function listStoredAgentTemplatesPendingReviewSync(
  workspaceId = DEFAULT_WORKSPACE_ID,
): StoredAgentTemplateRecord[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `SELECT
        workspace_id AS workspaceId,
        id,
        version,
        category,
        display_name AS displayName,
        short_description AS shortDescription,
        default_agent_name AS defaultAgentName,
        default_remark_name AS defaultRemarkName,
        default_title AS defaultTitle,
        summary,
        fit,
        traits_json AS traitsJson,
        instructions,
        skill_recommendations_json AS skillRecommendationsJson,
        source,
        source_slug AS sourceSlug,
        review_status AS reviewStatus,
        reviewed_by AS reviewedBy,
        reviewed_at AS reviewedAt,
        notes,
        created_at AS createdAt,
        updated_at AS updatedAt
      FROM agent_template
      WHERE workspace_id = ?
        AND review_status = 'pending'
        AND reviewed_at IS NULL
      ORDER BY LOWER(display_name) ASC, id ASC`,
    )
    .all(workspaceId) as Array<Record<string, unknown>>;

  return rows
    .map((row) => mapStoredAgentTemplateRecord(row))
    .filter((row): row is StoredAgentTemplateRecord => row !== null);
}
