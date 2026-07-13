import {
  createWorkspaceMembershipSync,
  createWorkspaceSync,
  getDatabase,
  withTransaction,
  type StoredWorkspaceMembershipRecord,
  type StoredWorkspaceRecord,
} from "@agent-space/db";
import { createDefaultWorkspaceState } from "@agent-space/domain/workspace";
import { writeWorkspaceStateSync } from "@agent-space/services";

export interface OwnedWorkspaceBootstrapInput {
  userId: string;
  displayName: string;
  workspaceName?: string;
}

export interface OwnedWorkspaceBootstrapResult {
  workspace: StoredWorkspaceRecord;
  membership: StoredWorkspaceMembershipRecord;
}

/**
 * Web 注册流程使用的 owned workspace 引导函数。
 *
 * 与 CLI 路径 `bootstrapOwnedWorkspaceForUserSync`（在 packages/services）区别：
 * - 本函数假设 userId 已由调用方在更早的步骤创建（用户已经在表单里设好密码，
 *   因此不需要 setup link，也不需要 owner email 参数）。
 * - 全部 PG 写入统一包在 `withTransaction` 里，避免部分写入状态。
 */
export function createOwnedWorkspaceForUserSync(
  input: OwnedWorkspaceBootstrapInput,
): OwnedWorkspaceBootstrapResult {
  const workspaceName = input.workspaceName?.trim() || resolveOwnedWorkspaceName(input.displayName);

  const db = getDatabase();
  return withTransaction(db, () => {
    const workspace = createWorkspaceSync({
      name: workspaceName,
      createdBy: input.userId,
    });
    const membership = createWorkspaceMembershipSync({
      workspaceId: workspace.id,
      userId: input.userId,
      role: "owner",
    });

    const initialState = createDefaultWorkspaceState();
    initialState.organizationName = workspace.name;
    initialState.humanMembers = [{ name: input.displayName, role: "Owner" }];
    initialState.channels = [];
    writeWorkspaceStateSync(initialState, workspace.id);

    return { workspace, membership };
  });
}

export function resolveOwnedWorkspaceName(displayName: string): string {
  const normalizedDisplayName = displayName.trim();
  if (normalizedDisplayName.length > 0) {
    return `${normalizedDisplayName}'s personal workspace`;
  }

  return "Personal workspace";
}
