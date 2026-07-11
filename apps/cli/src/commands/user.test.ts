import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, beforeEach } from "node:test";
import {
  SETUP_TOKEN_REVOKED,
  createWorkspaceSync,
  createUserSync,
  getDatabase,
  hashUserPasswordSetupToken,
  readUserByEmailSync,
  readUserPasswordSetupTokenByHashSync,
  readWorkspaceMembershipSync,
} from "@agent-space/db";
import { runUserCommand } from "./user.ts";

const originalCwd = process.cwd();
const originalAppUrl = process.env.AGENT_SPACE_APP_URL;
const tempRoot = mkdtempSync(join(tmpdir(), "agent-space-user-command-"));

before(() => {
  writeFileSync(join(tempRoot, "Target.md"), "# test\n");
  mkdirSync(join(tempRoot, "data"), { recursive: true });
  process.chdir(tempRoot);
  process.env.AGENT_SPACE_APP_URL = "http://test.local:1455";
});

beforeEach(() => {
  getDatabase().exec(`
    DELETE FROM user_password_setup_tokens;
    DELETE FROM auth_identity;
    DELETE FROM session;
    DELETE FROM workspace_membership;
    DELETE FROM workspace;
    DELETE FROM users;
  `);
});

interface CapturedOutput<T> {
  logs: string[];
  errors: string[];
  result: T;
}

function captureOutput<T>(fn: () => T): CapturedOutput<T> {
  const logs: string[] = [];
  const errors: string[] = [];
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (value?: unknown) => {
    logs.push(typeof value === "string" ? value : String(value));
  };
  console.error = (value?: unknown) => {
    errors.push(typeof value === "string" ? value : String(value));
  };
  try {
    const result = fn();
    return { logs, errors, result };
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
}

interface CreateUserPayload {
  ok: boolean;
  user: { id: string; email: string; displayName: string };
  workspace: { id: string; role: string } | null;
  setupLink: string;
  expiresAt: string;
}

function parseSetupToken(setupLink: string): string {
  const url = new URL(setupLink);
  const token = url.searchParams.get("token");
  assert.ok(token, "setup link must carry a token query param");
  return token;
}

test("user create provisions a user and emits a one-time setup link", () => {
  const { logs, result } = captureOutput(() =>
    runUserCommand("create", ["--email", "alice@example.com", "--name", "Alice", "--json"], "json"),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as CreateUserPayload;
  assert.equal(payload.ok, true);
  assert.equal(payload.user.email, "alice@example.com");
  assert.equal(payload.workspace, null);

  const user = readUserByEmailSync("alice@example.com");
  assert.ok(user);
  assert.equal(user!.id, payload.user.id);

  const token = parseSetupToken(payload.setupLink);
  assert.ok(token.startsWith("setup_"));

  const stored = readUserPasswordSetupTokenByHashSync(hashUserPasswordSetupToken(token));
  assert.ok(stored);
  assert.equal(stored!.userId, user!.id);
  assert.equal(stored!.used, 0);

  // 72h expiry window
  const ttlMs = new Date(stored!.expiresAt).getTime() - Date.now();
  assert.ok(ttlMs > 70 * 60 * 60 * 1000, "expiry should be at least 70h out");
  assert.ok(ttlMs < 74 * 60 * 60 * 1000, "expiry should be at most 74h out");
});

test("user create with --workspace --role attaches the membership", () => {
  const ws = createWorkspaceSync({ name: "Acme", createdBy: "system" });

  const { logs, result } = captureOutput(() =>
    runUserCommand(
      "create",
      ["--email", "bob@example.com", "--name", "Bob", "--workspace", ws.id, "--role", "admin", "--json"],
      "json",
    ),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as CreateUserPayload;
  assert.equal(payload.workspace?.id, ws.id);
  assert.equal(payload.workspace?.role, "admin");

  const user = readUserByEmailSync("bob@example.com");
  const membership = readWorkspaceMembershipSync(ws.id, user!.id);
  assert.equal(membership?.role, "admin");
});

test("user create defaults the role to member", () => {
  const ws = createWorkspaceSync({ name: "Acme", createdBy: "system" });

  const { logs, result } = captureOutput(() =>
    runUserCommand(
      "create",
      ["--email", "dave@example.com", "--name", "Dave", "--workspace", ws.id, "--json"],
      "json",
    ),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as CreateUserPayload;
  assert.equal(payload.workspace?.role, "member");
});

test("user create rejects a duplicate email", () => {
  createUserSync({ displayName: "Alice", primaryEmail: "alice@example.com" });

  const { errors, result } = captureOutput(() =>
    runUserCommand("create", ["--email", "alice@example.com", "--name", "Alice 2", "--json"], "json"),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /already exists/i);
});

test("user create rejects an unknown workspace", () => {
  const { errors, result } = captureOutput(() =>
    runUserCommand(
      "create",
      ["--email", "eve@example.com", "--name", "Eve", "--workspace", "no-such-ws", "--json"],
      "json",
    ),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /workspace/i);
});

test("user create requires --email and --name", () => {
  const { errors, result } = captureOutput(() =>
    runUserCommand("create", ["--email", "only@example.com", "--json"], "json"),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /usage|--name|--email/i);
});

test("user resend-setup-link revokes the old token and issues a fresh link", () => {
  const firstCapture = captureOutput(() =>
    runUserCommand("create", ["--email", "carol@example.com", "--name", "Carol", "--json"], "json"),
  );
  assert.equal(firstCapture.result, 0);
  const firstPayload = JSON.parse(firstCapture.logs.join("\n")) as CreateUserPayload;
  const oldToken = parseSetupToken(firstPayload.setupLink);
  const oldHash = hashUserPasswordSetupToken(oldToken);

  const { logs, result } = captureOutput(() =>
    runUserCommand("resend-setup-link", ["--email", "carol@example.com", "--json"], "json"),
  );
  assert.equal(result, 0);

  const secondPayload = JSON.parse(logs.join("\n")) as CreateUserPayload;
  const newToken = parseSetupToken(secondPayload.setupLink);
  assert.notEqual(oldToken, newToken);

  // old token is revoked
  const oldRecord = readUserPasswordSetupTokenByHashSync(oldHash);
  assert.equal(oldRecord?.used, SETUP_TOKEN_REVOKED);

  // new token is usable
  const newRecord = readUserPasswordSetupTokenByHashSync(hashUserPasswordSetupToken(newToken));
  assert.ok(newRecord);
  assert.equal(newRecord!.used, 0);
});

test("user resend-setup-link rejects an unknown email", () => {
  const { errors, result } = captureOutput(() =>
    runUserCommand("resend-setup-link", ["--email", "ghost@example.com", "--json"], "json"),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /not found|no user/i);
});

test("user with no subcommand prints usage and exits 1", () => {
  const { errors, result } = captureOutput(() => runUserCommand(undefined, [], "text"));
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /usage/i);
});

test.after(() => {
  process.chdir(originalCwd);
  if (originalAppUrl === undefined) {
    delete process.env.AGENT_SPACE_APP_URL;
  } else {
    process.env.AGENT_SPACE_APP_URL = originalAppUrl;
  }
});
