import {
  getSystemAgentTemplatePreset,
  resolveAgentTemplateSkillIds,
  resolveAgentTemplateSkillMatches,
  SYSTEM_AGENT_TEMPLATE_PRESETS,
  type AgentTemplateSkillMatch,
  type AgentTemplateSkillRecommendation,
  type SystemAgentTemplatePreset,
} from "@agent-space/domain";
import {
  isLegalPluginReviewStatus,
  listStoredAgentTemplatesPendingReviewSync,
  listStoredAgentTemplatesSync,
  markStoredAgentTemplateReviewSync,
  readStoredAgentTemplateSync,
  type LegalPluginReviewStatus,
  type MarkAgentTemplateReviewInput,
  type StoredAgentTemplateRecord,
} from "@agent-space/db";
import { listWorkspaceSkillsSync } from "../skills/skills.ts";

// J3 ⚠️ Apache 2.0 attribution 风险标注
// 用户已知风险:J3 ⚠️ Apache 2.0 attribution 缺失;强烈建议律所法务团队独立合规审查。
// re-export 法律域 review 状态类型守卫,让 services 层调用方不直接穿透到 db 包。
// 对应 issue #3 AC 第 4 项:运行时类型守卫 isLegalPluginReviewStatus 在 services 层新增。
export { isLegalPluginReviewStatus };

// ─── TS-003 P0-1 法律域 review notice / service 包装 ────────────────────────
//
// 数据流约定(对应 spec D-2 / D-8):
//  - markTemplateReviewStatusSync：CLI / web 共用写入入口；薄包装到 db 函数,
//    仅做格式转换,不重复校验(校验全部走 db validateMarkReviewInput,便于多端契约一致)。
//  - resolveLegalPluginReviewStatus:把 StoredAgentTemplateRecord 的 reviewStatus
//    翻译为 {status, notice},UI / CLI 顶部按 status 切换提示语,字符串锁死 spec D-8。

export interface LegalPluginReviewNotice {
  status: LegalPluginReviewStatus;
  notice: string;
}

// spec D-8 notice 字面量(律所复核提示语),三种状态对应三段文案,UI 共用。
const LEGAL_PLUGIN_REVIEW_NOTICES = {
  approved: "该模板已经律师复核通过，可放心使用。",
  flagged: "该模板有律师标记的疑点，请查看复核备注后再使用。",
  pending: "该模板尚待律师复核，仅作预览，请勿用于正式任务。",
} as const satisfies Record<LegalPluginReviewStatus, string>;

// 服务层入口:把 StoredAgentTemplateRecord 的 reviewStatus 翻译成 {status, notice}。
// 缺省 reviewer / reviewedAt / notes 视为 pending;旧数据 reviewStatus=undefined 时也回退 pending。
// 单元测试锁死三段字面量,提示语文案调整必须改 LEGAL_PLUGIN_REVIEW_NOTICES 同时更新测试。
export function resolveLegalPluginReviewStatus(
  record: Pick<StoredAgentTemplateRecord, "reviewStatus" | "reviewedBy" | "reviewedAt" | "notes">,
): LegalPluginReviewNotice {
  if (record.reviewStatus === "approved" || record.reviewStatus === "flagged") {
    return { status: record.reviewStatus, notice: LEGAL_PLUGIN_REVIEW_NOTICES[record.reviewStatus] };
  }
  return { status: "pending", notice: LEGAL_PLUGIN_REVIEW_NOTICES.pending };
}

// CLI / web 校审写入统一入口(service 薄包装,delegate 到 db 层)。
// 返回更新后的 StoredAgentTemplateRecord 供前端展示。
export function markTemplateReviewStatusSync(
  id: string,
  input: MarkAgentTemplateReviewInput,
  workspaceId?: string,
): StoredAgentTemplateRecord {
  return markStoredAgentTemplateReviewSync(id, input, workspaceId);
}

// 工作区下「待校审」模板列表(spec N-7 用于邮件提醒 + 待校审列表)。
// 按 idx_agent_template_workspace_review_status 部分索引加速,ORDER 与 db 函数一致。
export function listPendingReviewTemplatesSync(workspaceId?: string): StoredAgentTemplateRecord[] {
  return listStoredAgentTemplatesPendingReviewSync(workspaceId);
}

export interface ResolvedAgentTemplateForWorkspace {
  template: SystemAgentTemplatePreset;
  skillIds: string[];
  skillMatches: AgentTemplateSkillMatch[];
}

// 将数据库存储的导入模板记录转换为 domain 层预置形态。
// skillRecommendations 由 services 层从 JSON 反序列化；规则提取无法生成完整推荐，导入时默认空数组。
export function storedAgentTemplateToPreset(record: StoredAgentTemplateRecord): SystemAgentTemplatePreset {
  return {
    id: record.id,
    version: record.version,
    category: record.category,
    displayName: record.displayName,
    shortDescription: record.shortDescription,
    defaultAgentName: record.defaultAgentName,
    defaultRemarkName: record.defaultRemarkName,
    defaultTitle: record.defaultTitle,
    summary: record.summary,
    fit: record.fit,
    traits: record.traits,
    instructions: record.instructions,
    skillRecommendations: parseSkillRecommendations(record.skillRecommendationsJson),
    source: "agency-agents-zh",
    sourceSlug: record.sourceSlug,
  };
}

// 合并系统预置模板与当前工作区已导入的模板，返回统一列表供 Web UI 渲染。
// 系统预置 id 无前缀，导入模板 id 带 agency: 前缀，二者不冲突，直接拼接。
export function listAgentTemplatesForWorkspaceSync(workspaceId?: string): SystemAgentTemplatePreset[] {
  const systemPresets = SYSTEM_AGENT_TEMPLATE_PRESETS.map((preset) => ({
    ...preset,
    source: preset.source ?? ("system" as const),
  }));
  const stored = listStoredAgentTemplatesSync(workspaceId);
  const imported = stored.map((record) => storedAgentTemplateToPreset(record));
  return [...systemPresets, ...imported];
}

// 按 id 解析模板：优先系统预置常量，找不到则回退到工作区已导入的 agent_template 表。
export function resolveSystemAgentTemplateForWorkspaceSync(
  templateId: string,
  workspaceId?: string,
): ResolvedAgentTemplateForWorkspace {
  const systemPreset = getSystemAgentTemplatePreset(templateId);
  const template = systemPreset ?? resolveImportedTemplate(templateId, workspaceId);
  if (!template) {
    throw new Error(`Unknown agent template "${templateId}".`);
  }

  const workspaceSkills = listWorkspaceSkillsSync(workspaceId);
  return {
    template,
    skillIds: resolveAgentTemplateSkillIds(template, workspaceSkills),
    skillMatches: resolveAgentTemplateSkillMatches(template, workspaceSkills),
  };
}

// 从 agent_template 表按 id 读取导入模板并转换为预置形态；不存在返回 null。
function resolveImportedTemplate(templateId: string, workspaceId?: string): SystemAgentTemplatePreset | null {
  const record = readStoredAgentTemplateSync(templateId, workspaceId);
  if (!record) {
    return null;
  }
  return storedAgentTemplateToPreset(record);
}

// 宽松解析技能推荐 JSON；非法或非数组时返回空数组，避免脏数据阻断模板解析。
function parseSkillRecommendations(json: string): AgentTemplateSkillRecommendation[] {
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is AgentTemplateSkillRecommendation => {
      return (
        typeof item === "object" &&
        item !== null &&
        typeof item.key === "string" &&
        typeof item.label === "string" &&
        typeof item.requirement === "string" &&
        typeof item.sourceType === "string" &&
        typeof item.sourceUrl === "string" &&
        typeof item.description === "string" &&
        Array.isArray(item.aliases) &&
        Array.isArray(item.searchTerms)
      );
    });
  } catch {
    return [];
  }
}
