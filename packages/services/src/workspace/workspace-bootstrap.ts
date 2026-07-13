import {
  createUserPasswordSetupTokenSync,
  createUserSync,
  createWorkspaceMembershipSync,
  createWorkspaceSync,
  generateUserPasswordSetupToken,
  getDatabase,
  withTransaction,
  type StoredWorkspaceMembershipRecord,
  type StoredWorkspaceRecord,
  type StoredUserRecord,
} from "@agent-space/db";
import { createDefaultWorkspaceState } from "@agent-space/domain/workspace";
import { writeWorkspaceStateSync } from "../shared/state-io.ts";

/**
 * 共享引导函数：一次性创建 owner 用户、PG workspace 行、owner 角色成员关系、
 * 一次性密码设置令牌，并把 JSON 状态命名空间写入新 workspace 目录。
 *
 * 适用场景：
 * - CLI `workspace init --name ... --owner ... --owner-email ... --owner-role ...`
 *   （运维 / 自助模式建号入口，owner 通过 setup link 设密码）
 *
 * 不适用场景：
 * - Web 注册流程。用户已在表单里设好密码，不需要 setup link，应改用
 *   `apps/web/features/auth/user-workspaces.ts:createOwnedWorkspaceForUserSync`。
 *
 * 事务性：所有 PG 写入统一包在 `withTransaction` 里，任一步失败即回滚。
 * JSON 状态写入也在事务内：此时 `ensureWorkspaceRecordForStateSync` 命中已存在的
 * workspace 行，不会重复创建。
 */
export interface BootstrapOwnedWorkspaceInput {
  ownerEmail: string;
  ownerDisplayName: string;
  ownerRole: string;
  organizationName: string;
}

export interface BootstrapOwnedWorkspaceResult {
  workspace: { id: string; slug: string; name: string };
  owner: { id: string; email: string; displayName: string };
  membership: { role: "owner"; workspaceId: string; userId: string };
  setupLink: string;
  expiresAt: string;
}

export function bootstrapOwnedWorkspaceForUserSync(
  input: BootstrapOwnedWorkspaceInput,
): BootstrapOwnedWorkspaceResult {
  const db = getDatabase();
  return withTransaction(db, () => {
    // 1. 创建 owner 用户。createUserSync 内部已处理邮箱唯一性约束（重复邮箱会抛错）。
    const owner: StoredUserRecord = createUserSync({
      displayName: input.ownerDisplayName,
      primaryEmail: input.ownerEmail,
    });

    // 2. 创建 workspace 行（自动生成 id 和 slug）。
    const workspace: StoredWorkspaceRecord = createWorkspaceSync({
      name: input.organizationName,
      createdBy: owner.id,
    });

    // 3. 建立 owner 角色成员关系。
    const membership: StoredWorkspaceMembershipRecord = createWorkspaceMembershipSync({
      workspaceId: workspace.id,
      userId: owner.id,
      role: "owner",
    });

    // 4. 签发一次性密码设置令牌（72h 默认有效期）。
    const { token, tokenHash } = generateUserPasswordSetupToken();
    const tokenRecord = createUserPasswordSetupTokenSync({ userId: owner.id, tokenHash });

    // 5. JSON 状态写入命名空间目录（workspaceId 已存在，避免重复创建 PG 行）。
    const state = createDefaultWorkspaceState();
    state.organizationName = input.organizationName;
    state.humanMembers = [{ name: input.ownerDisplayName, role: input.ownerRole }];
    state.channels = [];
    writeWorkspaceStateSync(state, workspace.id);

    return {
      workspace: { id: workspace.id, slug: workspace.slug, name: workspace.name },
      owner: {
        id: owner.id,
        email: input.ownerEmail,
        displayName: owner.displayName ?? input.ownerDisplayName,
      },
      membership: {
        role: "owner",
        workspaceId: membership.workspaceId,
        userId: membership.userId,
      },
      setupLink: buildSetupLink(token),
      expiresAt: tokenRecord.expiresAt,
    };
  });
}

const DEFAULT_APP_URL = "http://127.0.0.1:1455";
const SETUP_PASSWORD_PATH = "/auth/setup-password";

function buildSetupLink(token: string): string {
  const base = (process.env.AGENT_SPACE_APP_URL?.trim() || DEFAULT_APP_URL).replace(/\/$/, "");
  return `${base}${SETUP_PASSWORD_PATH}?token=${encodeURIComponent(token)}`;
}