import {
  createDefaultWorkspaceState,
  createWorkspaceSnapshot,
  type AgentSpaceState,
  type WorkspaceSnapshot,
} from "@agent-space/domain/workspace";
import { listWorkspacesSync, readWorkspaceSync } from "@agent-space/db";
import { ensureWorkspaceStateSync, writeWorkspaceStateSync, getWorkspaceDatabaseFilePath } from "../shared/state-io.ts";
import { sameValue } from "../shared/helpers.ts";

export function bootstrapWorkspaceSync(input: {
  organizationName: string;
  ownerName: string;
  ownerRole: string;
  firstChannelName: string;
}, workspaceId?: string): AgentSpaceState {
  const state = createDefaultWorkspaceState();
  state.organizationName = input.organizationName;
  state.humanMembers = [{ name: input.ownerName, role: input.ownerRole }];
  state.channels = [
    {
      name: input.firstChannelName,
      humanMembers: 1,
      employeeNames: [],
    },
  ];

  return writeWorkspaceStateSync(state, workspaceId);
}

export function initializeOrganizationSync(input: {
  organizationName: string;
  ownerName: string;
  ownerRole: string;
  firstChannelName?: string;
}, workspaceId?: string): AgentSpaceState {
  return bootstrapWorkspaceSync({
    organizationName: input.organizationName,
    ownerName: input.ownerName,
    ownerRole: input.ownerRole,
    firstChannelName: input.firstChannelName ?? "总控室",
  }, workspaceId);
}

export function addHumanMemberSync(input: { name: string; role: string }, workspaceId?: string): AgentSpaceState {
  const state = ensureWorkspaceStateSync(workspaceId);

  if (!state.humanMembers.some((member) => sameValue(member.name, input.name))) {
    state.humanMembers.push({ name: input.name, role: input.role });
  }

  return writeWorkspaceStateSync(state, workspaceId);
}

export function readWorkspaceSnapshotSync(): WorkspaceSnapshot {
  return createWorkspaceSnapshot(ensureWorkspaceStateSync());
}

export function readWorkspaceSummarySync(workspaceId?: string): Record<string, string | number> {
  const state = ensureWorkspaceStateSync(workspaceId);
  const snapshot = createWorkspaceSnapshot(state);
  const base: Record<string, string | number> = {
    mode: "im",
    organization: state.organizationName,
    database: getWorkspaceDatabaseFilePath(),
    onlineDigitalEmployees: snapshot.stats[0]?.value ?? "00",
    pendingHandoffs: snapshot.stats[1]?.value ?? "00",
    humanParticipants: snapshot.stats[2]?.value ?? "00",
    channels: state.channels.length,
    materials: state.materials.length,
    messages: state.messages.length,
    tasks: state.tasks.length,
    activeEmployees: state.activeEmployees.length,
  };

  // 当指定了 workspaceId 时，附带返回该 workspace 的 id/slug，方便 CLI
  // `workspace status --workspace X` 把这两个关键标识回显给运维人员。
  if (workspaceId) {
    const meta = readWorkspaceSync(workspaceId);
    if (meta) {
      base.workspaceId = meta.id;
      base.workspaceSlug = meta.slug;
    } else {
      base.workspaceId = workspaceId;
    }
  }

  return base;
}

/**
 * 列出 PG 中所有未被归档的工作空间（按 created_at 倒序）。
 * 用于 CLI `workspace list --json`，方便用户拿到 id/slug。
 */
export function listWorkspaceSummariesSync(): Array<{
  id: string;
  slug: string;
  name: string;
  createdBy: string;
  createdAt: string;
}> {
  return listWorkspacesSync().map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  }));
}
