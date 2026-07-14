import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, beforeEach } from "node:test";
import type { ActiveEmployee, ChannelRecord } from "@agent-space/domain/workspace";
import {
  BUILTIN_GOOGLE_WORKSPACE_CLI_SKILL_NAME,
  BUILTIN_WORKSPACE_CONTEXT_SKILL_NAME,
  createEmployeeSync,
  initializeOrganizationSync,
  listWorkspaceSkillsSync,
  readWorkspaceStateSnapshotSync,
  readWorkspaceStateSync,
  resetWorkspaceStateSync,
  writeWorkspaceStateSync,
} from "@agent-space/services";
import {
  createUserSync,
  getDatabase,
  hashUserPasswordSetupToken,
  listWorkspacesSync,
  readUserByEmailSync,
  readUserPasswordSetupTokenByHashSync,
  readWorkspaceMembershipSync,
} from "@agent-space/db";
import { runWorkspaceCommand } from "./workspace.ts";

const originalCwd = process.cwd();
const originalAgentEnv = process.env.AGENT_SPACE_CONTEXT_AGENT_NAME;
const originalTaskEnv = process.env.AGENT_SPACE_CONTEXT_TASK_ID;
const originalAppUrl = process.env.AGENT_SPACE_APP_URL;
const tempRoot = mkdtempSync(join(tmpdir(), "agent-space-workspace-command-"));

before(() => {
  writeFileSync(join(tempRoot, "Target.md"), "# test\n");
  mkdirSync(join(tempRoot, "data"), { recursive: true });
  process.chdir(tempRoot);
  process.env.AGENT_SPACE_APP_URL = "http://test.local:1455";
});

// 与 user.test.ts 对齐：每个 case 前清空 PG（共享测试 workspace 数据库）。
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

interface InitPayload {
  ok: boolean;
  workspace: { id: string; slug: string; name: string };
  owner: { id: string; email: string; displayName: string; role: string };
  setupLink: string;
  expiresAt: string;
}

function parseSetupToken(setupLink: string): string {
  const url = new URL(setupLink);
  const token = url.searchParams.get("token");
  assert.ok(token, "setup link must carry a token query param");
  return token;
}

test("workspace context resolve-entity infers the current agent from runtime env", () => {
  seedWorkspace();
  process.env.AGENT_SPACE_CONTEXT_AGENT_NAME = "Test";
  delete process.env.AGENT_SPACE_CONTEXT_TASK_ID;

  const logs: string[] = [];
  const originalLog = console.log;
  console.log = (value?: unknown) => {
    logs.push(typeof value === "string" ? value : String(value));
  };

  try {
    const exitCode = runWorkspaceCommand("context", ["resolve-entity", "--query", "个人助手"], "json");
    assert.equal(exitCode, 0);
  } finally {
    console.log = originalLog;
  }

  const payload = JSON.parse(logs.join("\n")) as { name: string };
  assert.equal(payload.name, "Tianyu's assistant");
});

test("workspace initialization includes the builtin workspace-context skill", () => {
  resetWorkspaceStateSync();
  initializeOrganizationSync({
    organizationName: "Northstar Labs",
    ownerName: "Tianyu",
    ownerRole: "Founder",
    firstChannelName: "tour visit",
  });

  assert.ok(listWorkspaceSkillsSync().some((skill) => skill.name === BUILTIN_WORKSPACE_CONTEXT_SKILL_NAME));
  assert.ok(listWorkspaceSkillsSync().some((skill) => skill.name === BUILTIN_GOOGLE_WORKSPACE_CLI_SKILL_NAME));
});

test("workspace context command refuses to run without runtime context", () => {
  delete process.env.AGENT_SPACE_CONTEXT_AGENT_NAME;
  delete process.env.AGENT_SPACE_CONTEXT_TASK_ID;

  const errors: string[] = [];
  const originalError = console.error;
  console.error = (value?: unknown) => {
    errors.push(typeof value === "string" ? value : String(value));
  };

  try {
    const exitCode = runWorkspaceCommand("context", ["list-entities"], "json");
    assert.equal(exitCode, 1);
  } finally {
    console.error = originalError;
  }

  assert.match(errors.join("\n"), /only available inside an agent task runtime/i);
});

test("workspace init creates PG workspace + owner user + membership + setup link", () => {
  const { logs, result } = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as InitPayload;
  assert.equal(payload.ok, true);
  assert.equal(payload.workspace.name, "明理律师事务所");
  assert.equal(payload.owner.email, "wang@minglilaw.com");
  assert.equal(payload.owner.role, "owner");

  // PG 工作空间行
  const all = listWorkspacesSync();
  const ws = all.find((w) => w.id === payload.workspace.id);
  assert.ok(ws, "workspace row must be persisted in PG");
  assert.equal(ws!.name, "明理律师事务所");
  assert.equal(ws!.createdBy, payload.owner.id);

  // PG 用户行
  const user = readUserByEmailSync("wang@minglilaw.com");
  assert.ok(user);
  assert.equal(user!.id, payload.owner.id);

  // PG 成员关系
  const membership = readWorkspaceMembershipSync(payload.workspace.id, payload.owner.id);
  assert.equal(membership?.role, "owner");

  // setup link 可解析
  const token = parseSetupToken(payload.setupLink);
  assert.ok(token.startsWith("setup_"));
  const stored = readUserPasswordSetupTokenByHashSync(hashUserPasswordSetupToken(token));
  assert.ok(stored);
  assert.equal(stored!.used, 0);

  // JSON 状态落到 PG workspace_snapshot 行（以 organizationName 和 owner 角色作为断言）
  const snapshot = readWorkspaceStateSnapshotSync(payload.workspace.id);
  assert.equal(snapshot.organizationName, "明理律师事务所");
  assert.equal(snapshot.humanMembers[0]?.name, "王主任");
  assert.equal(snapshot.humanMembers[0]?.role, "主任合伙人");
});

test("workspace init rejects a duplicate owner email", () => {
  createUserSync({ displayName: "Existing", primaryEmail: "wang@minglilaw.com" });

  const { errors, result } = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /already exists/i);
});

test("workspace init requires --owner-email", () => {
  const { errors, result } = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(result, 1);
  assert.match(errors.join("\n"), /usage|--owner-email/i);
});

test("workspace init --reset clears JSON state but preserves PG", () => {
  // 先建一个 PG-backed workspace
  const { logs: initLogs, result: initResult } = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(initResult, 0);
  const initPayload = JSON.parse(initLogs.join("\n")) as InitPayload;
  // 验证 PG workspace_snapshot 行被 init 写入
  const snapshot = readWorkspaceStateSnapshotSync(initPayload.workspace.id);
  assert.equal(snapshot.organizationName, "明理律师事务所");

  // 跑 --reset（默认作用于 default 工作区，不会动我们刚建的工作空间）
  const resetResult = captureOutput(() =>
    runWorkspaceCommand("init", ["--reset", "--json"], "json"),
  );
  assert.equal(resetResult.result, 0);
  const resetPayload = JSON.parse(resetResult.logs.join("\n")) as { ok: boolean; reset: boolean };
  assert.equal(resetPayload.reset, true);

  // 明理工作空间的 PG 行还在
  const ws = listWorkspacesSync().find((w) => w.id === initPayload.workspace.id);
  assert.ok(ws, "明理 workspace row should still exist after --reset");
  const user = readUserByEmailSync("wang@minglilaw.com");
  assert.ok(user, "owner user row should still exist after --reset");
});

// ─── workspace list / workspace status --workspace ────────────────────────
// 覆盖用户上一轮反馈："workspace status --json 拿不到 workspace.id"，
// 修复方式为：status 接受 --workspace 并回显；新增 list 一并列出。

interface ListPayload {
  ok: boolean;
  count: number;
  workspaces: Array<{ id: string; slug: string; name: string; createdBy: string; createdAt: string }>;
}

test("workspace list --json 列出全部未被归档的 PG workspace（包含 id/slug）", () => {
  // 先 init 一个 PG-backed workspace，确保至少有一条记录
  const initCapture = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(initCapture.result, 0);

  const { logs, result } = captureOutput(() =>
    runWorkspaceCommand("list", ["--json"], "json"),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as ListPayload;
  assert.equal(payload.ok, true);
  assert.ok(payload.count >= 1);
  // 至少包含明理这个 workspace
  const target = payload.workspaces.find((w) => w.name === "明理律师事务所");
  assert.ok(target, "list 必须包含刚 init 创建的 workspace");
  assert.ok(target!.id.length > 0);
  assert.ok(target!.slug.length > 0);
  // createdBy 应等于 owner.id（来自 init 输出）
  const initPayload = JSON.parse(initCapture.logs.join("\n")) as InitPayload;
  assert.equal(target!.createdBy, initPayload.owner.id);
  // ISO 时间戳格式
  assert.match(target!.createdAt, /^\d{4}-\d{2}-\d{2}T/);
});

test("workspace list 在空 PG 时返回 ok / count=0 / workspaces=[]", () => {
  // beforeEach 已经清空 workspace 表；这里直接验证空表行为
  const { logs, result } = captureOutput(() =>
    runWorkspaceCommand("list", ["--json"], "json"),
  );
  assert.equal(result, 0);

  const payload = JSON.parse(logs.join("\n")) as ListPayload;
  assert.equal(payload.ok, true);
  assert.equal(payload.count, 0);
  assert.deepEqual(payload.workspaces, []);
});

test("workspace status --workspace <id> 把 workspaceId / workspaceSlug 回显在 JSON 里", () => {
  // 先建一个 PG workspace
  const initCapture = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(initCapture.result, 0);
  const initPayload = JSON.parse(initCapture.logs.join("\n")) as InitPayload;

  // status --workspace 用 init 拿到的 id
  const { logs, result } = captureOutput(() =>
    runWorkspaceCommand(
      "status",
      ["--workspace", initPayload.workspace.id, "--json"],
      "json",
    ),
  );
  assert.equal(result, 0);

  const summary = JSON.parse(logs.join("\n")) as Record<string, string | number>;
  assert.equal(summary.organization, "明理律师事务所");
  assert.equal(summary.workspaceId, initPayload.workspace.id);
  assert.equal(summary.workspaceSlug, initPayload.workspace.slug);
});

test("workspace status --workspace <slug> 也能解析（slug 等价 id）", () => {
  const initCapture = captureOutput(() =>
    runWorkspaceCommand(
      "init",
      [
        "--name", "明理律师事务所",
        "--owner", "王主任",
        "--owner-email", "wang@minglilaw.com",
        "--owner-role", "主任合伙人",
        "--json",
      ],
      "json",
    ),
  );
  assert.equal(initCapture.result, 0);
  const initPayload = JSON.parse(initCapture.logs.join("\n")) as InitPayload;

  const { logs, result } = captureOutput(() =>
    runWorkspaceCommand(
      "status",
      ["--workspace", initPayload.workspace.slug, "--json"],
      "json",
    ),
  );
  assert.equal(result, 0);

  const summary = JSON.parse(logs.join("\n")) as Record<string, string | number>;
  assert.equal(summary.workspaceId, initPayload.workspace.id);
  assert.equal(summary.workspaceSlug, initPayload.workspace.slug);
});

function seedWorkspace(): void {
  resetWorkspaceStateSync();
  initializeOrganizationSync({
    organizationName: "Northstar Labs",
    ownerName: "Tianyu",
    ownerRole: "Founder",
    firstChannelName: "tour visit",
  });

  writeWorkspaceStateSync({
    ...resetWorkspaceStateSync(),
    organizationName: "Northstar Labs",
    pendingHandoffs: 0,
    humanMembers: [{ name: "Tianyu", role: "Founder" }],
    activeEmployees: [],
    directConversations: [],
    channels: [
      {
        name: "tour visit",
        humanMembers: 1,
        employeeNames: ["Test", "Tianyu's assistant"],
      },
    ],
    channelDocuments: [],
    channelDocumentVersions: [],
    channelDocumentBlocks: [],
    channelDocumentAccesses: [],
    channelDocumentChangeSets: [],
    channelDocumentConflicts: [],
    channelDocumentPresences: [],
    channelDocumentRuns: [],
    channelDocumentRunSteps: [],
    materials: [],
    messages: [
      {
        id: "message-1",
        channel: "tour visit",
        speaker: "你",
        role: "human",
        time: "15:09",
        summary: "@个人助手 你看一下这个文件。",
        status: "completed",
        mentions: [
          {
            agentId: "Tianyu's assistant",
            label: "个人助手",
            token: "个人助手",
            mentionType: "agent",
            inChannel: true,
          },
        ],
      },
    ],
    tasks: [],
    approvals: [],
    ledger: [],
  });
  createEmployeeSync({
    name: "Test",
    role: "Agent",
    remarkName: "Test",
    summary: "Test",
    fit: "Test",
    origin: "seed",
  });
  createEmployeeSync({
    name: "Tianyu's assistant",
    role: "Assistant",
    remarkName: "个人助手",
    summary: "Personal assistant",
    fit: "Personal assistant",
    origin: "seed",
  });
  const state = readWorkspaceStateSync();
  state.activeEmployees = state.activeEmployees.map((employee: ActiveEmployee) =>
    employee.name === "Test" || employee.name === "Tianyu's assistant"
      ? {
          ...employee,
          channels: ["tour visit"],
        }
      : employee,
  );
  state.channels = state.channels.map((channel: ChannelRecord) =>
    channel.name === "tour visit"
      ? {
          ...channel,
          employeeNames: ["Test", "Tianyu's assistant"],
        }
      : channel,
  );
  writeWorkspaceStateSync(state);
}

test.after(() => {
  process.chdir(originalCwd);
  if (originalAgentEnv) {
    process.env.AGENT_SPACE_CONTEXT_AGENT_NAME = originalAgentEnv;
  } else {
    delete process.env.AGENT_SPACE_CONTEXT_AGENT_NAME;
  }
  if (originalTaskEnv) {
    process.env.AGENT_SPACE_CONTEXT_TASK_ID = originalTaskEnv;
  } else {
    delete process.env.AGENT_SPACE_CONTEXT_TASK_ID;
  }
});
