import {
  bootstrapOwnedWorkspaceForUserSync,
  listWorkspaceContextChannelsSync,
  listWorkspaceContextDocumentsSync,
  listWorkspaceContextEntitiesSync,
  listWorkspaceSummariesSync,
  resolveWorkspaceContextEntitySync,
  readWorkspaceSummarySync,
  resetWorkspaceStateSync,
  searchWorkspaceContextMessagesSync,
} from "@agent-space/services";
import { readQueuedTaskSync, readUserByEmailSync } from "@agent-space/db";
import { getStringFlag, parseArgs } from "../lib/args.ts";
import { writeData, type OutputFormat } from "../lib/format.ts";

const WORKSPACE_CONTEXT_AGENT_ENV = "AGENT_SPACE_CONTEXT_AGENT_NAME";
const WORKSPACE_CONTEXT_TASK_ENV = "AGENT_SPACE_CONTEXT_TASK_ID";

export function runWorkspaceCommand(
  subcommand: string | undefined,
  args: string[],
  format: OutputFormat,
): number {
  if (subcommand === "context") {
    return runWorkspaceContextCommand(args, format);
  }

  if (subcommand === "status") {
    const { flags } = parseArgs(args);
    const workspaceRef = getStringFlag(flags, "workspace");
    if (workspaceRef && !workspaceRef.trim()) {
      console.error("Usage: agent-space workspace status [--workspace <id|slug>] [--json]");
      return 1;
    }
    // 不传 --workspace 时维持旧行为（默认工作区 / legacy IM demo）；
    // 传了时由 readWorkspaceSummarySync 把 id/slug 一并回显，方便运维确认上下文。
    writeData(format, readWorkspaceSummarySync(workspaceRef?.trim() || undefined));
    return 0;
  }

  if (subcommand === "list") {
    // 列出所有未归档的 PG workspace，按 created_at DESC。
    // 用于 CLI 用户在拿不到 id/slug 时确认 workspace 标识。
    const summaries = listWorkspaceSummariesSync();
    writeData(format, { ok: true, count: summaries.length, workspaces: summaries });
    return 0;
  }

  if (subcommand === "init") {
    const { flags } = parseArgs(args);
    const organizationName = getStringFlag(flags, "name");
    const ownerName = getStringFlag(flags, "owner");
    const ownerEmail = getStringFlag(flags, "owner-email");
    const ownerRole = getStringFlag(flags, "owner-role");
    const shouldReset = flags.reset === true;

    if (!shouldReset && (!organizationName || !ownerName || !ownerEmail || !ownerRole)) {
      console.error(
        "Usage: agent-space workspace init --reset [--json]\n" +
        "       agent-space workspace init --name <organization> --owner <name> --owner-email <email> --owner-role <role> [--json]\n" +
        "Note: --reset only clears JSON state for the default workspace; it does NOT touch PostgreSQL.\n" +
        "      To create a new PG-backed workspace, run the second form (with --owner-email).",
      );
      console.error("Refusing to reset the workspace without an explicit --reset flag.");
      return 1;
    }

    if (shouldReset) {
      // --reset 只清 default 工作区的 JSON 状态，不动 PG 数据（避免误删生产数据）。
      // 详见 plan 文件 §3 "CLI `workspace init` 改造 --reset 行为决策"。
      const state = resetWorkspaceStateSync();
      writeData(format, {
        ok: true,
        reset: true,
        organization: state.organizationName,
        owner: state.humanMembers[0]?.name ?? null,
        ownerRole: state.humanMembers[0]?.role ?? null,
      });
      return 0;
    }

    // 邮箱已存在预检：防止静默覆盖已有账号（设计决策）。
    if (readUserByEmailSync(ownerEmail!)) {
      console.error(`A user with email '${ownerEmail}' already exists.`);
      console.error(
        "Refusing to bind an existing user to a new workspace via 'workspace init'. " +
          "Use 'agent-space user create --email <existing> --workspace <existing>' to add the user to an existing workspace, " +
          "or pick a different --owner-email.",
      );
      return 1;
    }

    const result = bootstrapOwnedWorkspaceForUserSync({
      ownerEmail: ownerEmail!,
      ownerDisplayName: ownerName!,
      ownerRole: ownerRole!,
      organizationName: organizationName!,
    });

    writeData(format, {
      ok: true,
      workspace: result.workspace,
      owner: {
        id: result.owner.id,
        email: ownerEmail,
        displayName: result.owner.displayName,
        role: result.membership.role,
      },
      setupLink: result.setupLink,
      expiresAt: result.expiresAt,
    });
    return 0;
  }

  console.error("Usage: agent-space workspace status [--workspace <id|slug>] [--json]");
  console.error("   or: agent-space workspace list [--json]");
  console.error("   or: agent-space workspace context <subcommand> [options] [--json]");
  console.error(
    "   or: agent-space workspace init --reset [--json]",
  );
  console.error(
    "   or: agent-space workspace init --name <organization> --owner <name> --owner-email <email> --owner-role <role> [--json]",
  );
  return 1;
}

function runWorkspaceContextCommand(args: string[], format: OutputFormat): number {
  const parsed = parseArgs(args);
  const action = parsed.positionals[0];
  const agentName = resolveWorkspaceContextAgentName();

  if (!agentName) {
    console.error(
      `Workspace context is only available inside an agent task runtime. Missing ${WORKSPACE_CONTEXT_AGENT_ENV} / ${WORKSPACE_CONTEXT_TASK_ENV}.`,
    );
    return 1;
  }

  if (action === "list-entities") {
    writeData(format, listWorkspaceContextEntitiesSync(agentName));
    return 0;
  }

  if (action === "resolve-entity") {
    const query = getStringFlag(parsed.flags, "query")?.trim();
    if (!query) {
      console.error("Usage: agent-space workspace context resolve-entity --query <text> [--json]");
      return 1;
    }
    writeData(format, resolveWorkspaceContextEntitySync(agentName, query) ?? { entity: null });
    return 0;
  }

  if (action === "list-channels") {
    writeData(format, listWorkspaceContextChannelsSync(agentName));
    return 0;
  }

  if (action === "search-messages") {
    const query = getStringFlag(parsed.flags, "query")?.trim();
    if (!query) {
      console.error("Usage: agent-space workspace context search-messages --query <text> [--channel <name>] [--json]");
      return 1;
    }
    writeData(
      format,
      searchWorkspaceContextMessagesSync(agentName, query, getStringFlag(parsed.flags, "channel") ?? undefined),
    );
    return 0;
  }

  if (action === "list-documents") {
    writeData(format, listWorkspaceContextDocumentsSync(agentName, getStringFlag(parsed.flags, "channel") ?? undefined));
    return 0;
  }

  console.error("Usage:");
  console.error("  agent-space workspace context list-entities [--json]");
  console.error("  agent-space workspace context resolve-entity --query <text> [--json]");
  console.error("  agent-space workspace context list-channels [--json]");
  console.error("  agent-space workspace context search-messages --query <text> [--channel <name>] [--json]");
  console.error("  agent-space workspace context list-documents [--channel <name>] [--json]");
  return 1;
}

function resolveWorkspaceContextAgentName(): string | undefined {
  const directAgentName = process.env[WORKSPACE_CONTEXT_AGENT_ENV]?.trim();
  if (directAgentName) {
    return directAgentName;
  }

  const taskId = process.env[WORKSPACE_CONTEXT_TASK_ENV]?.trim();
  if (!taskId) {
    return undefined;
  }

  return readQueuedTaskSync(taskId)?.agentId;
}
