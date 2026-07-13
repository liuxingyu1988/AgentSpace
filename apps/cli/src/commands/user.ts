import {
  createUserPasswordSetupTokenSync,
  createUserSync,
  disableUserSync,
  enableUserSync,
  generateUserPasswordSetupToken,
  getDatabase,
  readUserByEmailSync,
  readWorkspaceSync,
  revokeAllUnusedSetupTokensForUserSync,
  upsertWorkspaceMembershipSync,
  withTransaction,
  type WorkspaceRole,
} from "@agent-space/db";
import { getStringFlag, parseArgs } from "../lib/args.ts";
import { writeData, type OutputFormat } from "../lib/format.ts";

const DEFAULT_APP_URL = "http://127.0.0.1:1455";
const SETUP_PASSWORD_PATH = "/auth/setup-password";
const VALID_ROLES: ReadonlySet<WorkspaceRole> = new Set(["owner", "admin", "member"]);

const USER_CREATE_USAGE = `Usage: agent-space user create --email <email> --name <name> [--workspace <id|slug> --role <role>] [--json]
  --email      User email (required)
  --name       Display name (required)
  --workspace  Workspace id or slug to attach the user to (optional)
  --role       Workspace role: owner|admin|member (default: member)

Provisions a user without a password and emits a one-time password-setup link (72h expiry).`;

const USER_RESEND_USAGE = `Usage: agent-space user resend-setup-link --email <email> [--json]
Revokes every prior unused setup token for the user and emits a fresh password-setup link.`;

const USER_USAGE = `Usage: agent-space user <subcommand> [options] [--json]
Subcommands:
  create              Provision a user and emit a one-time setup link.
  resend-setup-link   Revoke old tokens and emit a fresh setup link.
  disable             Disable a user (blocks login and invalidates sessions).
  enable              Re-enable a disabled user.`;

export function runUserCommand(
  subcommand: string | undefined,
  args: string[],
  format: OutputFormat,
): number {
  if (subcommand === "create") {
    return runUserCreateCommand(args, format);
  }
  if (subcommand === "resend-setup-link") {
    return runUserResendSetupLinkCommand(args, format);
  }
  if (subcommand === "disable") {
    return runUserDisableCommand(args, format);
  }
  if (subcommand === "enable") {
    return runUserEnableCommand(args, format);
  }

  console.error(USER_USAGE);
  return 1;
}

function runUserCreateCommand(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const email = getStringFlag(flags, "email")?.trim();
  const name = getStringFlag(flags, "name")?.trim();
  const workspaceRef = getStringFlag(flags, "workspace")?.trim();
  const roleFlag = getStringFlag(flags, "role")?.trim() ?? "member";

  if (!email || !name) {
    console.error(USER_CREATE_USAGE);
    console.error("--email and --name are required.");
    return 1;
  }

  if (!VALID_ROLES.has(roleFlag as WorkspaceRole)) {
    console.error(USER_CREATE_USAGE);
    console.error(`Invalid --role '${roleFlag}'. Must be one of: owner, admin, member.`);
    return 1;
  }
  const role = roleFlag as WorkspaceRole;

  if (readUserByEmailSync(email)) {
    console.error(`A user with email '${email}' already exists.`);
    return 1;
  }

  let workspaceId: string | undefined;
  if (workspaceRef) {
    const workspace = readWorkspaceSync(workspaceRef);
    if (!workspace) {
      console.error(
        `Workspace '${workspaceRef}' not found. Run 'agent-space workspace init --name <org> --owner <name> --owner-email <email> --owner-role <role>' to create one, or pass a workspace id/slug from 'agent-space workspace status'.`,
      );
      return 1;
    }
    workspaceId = workspace.id;
  }

  const db = getDatabase();
  const result = withTransaction(db, () => {
    const user = createUserSync({ displayName: name, primaryEmail: email });
    if (workspaceId) {
      upsertWorkspaceMembershipSync({ workspaceId, userId: user.id, role });
    }
    const { token, tokenHash } = generateUserPasswordSetupToken();
    const tokenRecord = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });
    return { user, token, tokenRecord, workspaceId };
  });

  writeData(format, {
    ok: true,
    user: {
      id: result.user.id,
      email: result.user.primaryEmail ?? email,
      displayName: result.user.displayName,
    },
    workspace: result.workspaceId ? { id: result.workspaceId, role } : null,
    setupLink: buildSetupLink(result.token),
    expiresAt: result.tokenRecord.expiresAt,
  });
  return 0;
}

function runUserResendSetupLinkCommand(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const email = getStringFlag(flags, "email")?.trim();
  if (!email) {
    console.error(USER_RESEND_USAGE);
    console.error("--email is required.");
    return 1;
  }

  const user = readUserByEmailSync(email);
  if (!user) {
    console.error(`No user found for email '${email}'.`);
    return 1;
  }

  const db = getDatabase();
  const result = withTransaction(db, () => {
    revokeAllUnusedSetupTokensForUserSync(user.id);
    const { token, tokenHash } = generateUserPasswordSetupToken();
    const tokenRecord = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });
    return { token, tokenRecord };
  });

  writeData(format, {
    ok: true,
    user: {
      id: user.id,
      email: user.primaryEmail ?? email,
      displayName: user.displayName,
    },
    setupLink: buildSetupLink(result.token),
    expiresAt: result.tokenRecord.expiresAt,
  });
  return 0;
}

const USER_DISABLE_USAGE = `Usage: agent-space user disable --email <email> [--reason "<reason>"] [--json]
Disables a user: sets disabled_at, blocks future logins, and invalidates existing sessions on the next request.`;

const USER_ENABLE_USAGE = `Usage: agent-space user enable --email <email> [--json]
Re-enables a previously disabled user by clearing disabled_at and disabled_reason.`;

function runUserDisableCommand(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const email = getStringFlag(flags, "email")?.trim();
  const reason = getStringFlag(flags, "reason")?.trim();

  if (!email) {
    console.error(USER_DISABLE_USAGE);
    console.error("--email is required.");
    return 1;
  }

  const user = readUserByEmailSync(email);
  if (!user) {
    console.error(`No user found for email '${email}'.`);
    return 1;
  }

  const updated = disableUserSync(user.id, reason);
  writeData(format, {
    ok: true,
    user: {
      id: user.id,
      email: user.primaryEmail ?? email,
      displayName: user.displayName,
    },
    disabledAt: updated?.disabledAt ?? null,
    disabledReason: updated?.disabledReason ?? null,
  });
  return 0;
}

function runUserEnableCommand(args: string[], format: OutputFormat): number {
  const { flags } = parseArgs(args);
  const email = getStringFlag(flags, "email")?.trim();
  if (!email) {
    console.error(USER_ENABLE_USAGE);
    console.error("--email is required.");
    return 1;
  }

  const user = readUserByEmailSync(email);
  if (!user) {
    console.error(`No user found for email '${email}'.`);
    return 1;
  }

  enableUserSync(user.id);
  writeData(format, {
    ok: true,
    user: {
      id: user.id,
      email: user.primaryEmail ?? email,
      displayName: user.displayName,
    },
    disabledAt: null,
    disabledReason: null,
  });
  return 0;
}

function buildSetupLink(token: string): string {
  const base = (process.env.AGENT_SPACE_APP_URL?.trim() || DEFAULT_APP_URL).replace(/\/$/, "");
  return `${base}${SETUP_PASSWORD_PATH}?token=${encodeURIComponent(token)}`;
}
