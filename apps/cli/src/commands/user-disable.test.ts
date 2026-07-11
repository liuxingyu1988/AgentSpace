import test, { after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createUserSync,
  getDatabase,
  readUserByEmailSync,
} from "@agent-space/db";
import { runUserCommand } from "./user.ts";

const originalCwd = process.cwd();
const tempRoot = mkdtempSync(join(tmpdir(), "agent-space-user-disable-"));

before(() => {
  writeFileSync(join(tempRoot, "Target.md"), "# test\n");
  mkdirSync(join(tempRoot, "data"), { recursive: true });
  process.chdir(tempRoot);
  process.env.AGENT_SPACE_APP_URL = "http://test.local:1455";
});

beforeEach(() => {
  const db = getDatabase();
  db.exec("DELETE FROM user_password_setup_tokens");
  db.exec("DELETE FROM auth_identity");
  db.exec("DELETE FROM session");
  db.exec("DELETE FROM workspace_membership");
  db.exec("DELETE FROM workspace_snapshot");
  db.exec("DELETE FROM workspace");
  db.exec("DELETE FROM users");
});

after(() => {
  process.chdir(originalCwd);
});

interface CapturedOutput {
  stdout: string;
  stderr: string;
  code: number;
}

function captureOutput(run: () => number): CapturedOutput {
  let stdout = "";
  let stderr = "";
  const originalLog = console.log;
  const originalError = console.error;
  console.log = (...args: unknown[]) => {
    stdout += args.map((value) => String(value)).join(" ") + "\n";
  };
  console.error = (...args: unknown[]) => {
    stderr += args.map((value) => String(value)).join(" ") + "\n";
  };
  let code = 1;
  try {
    code = run();
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }
  return { stdout, stderr, code };
}

test("user disable sets disabledAt and disabledReason", () => {
  createUserSync({ displayName: "To Disable", primaryEmail: "disable@example.com" });

  const { stdout, code } = captureOutput(() =>
    runUserCommand("disable", ["--email", "disable@example.com", "--reason", "policy violation"], "json"),
  );

  assert.equal(code, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.user.email, "disable@example.com");
  assert.ok(payload.disabledAt);
  assert.equal(payload.disabledReason, "policy violation");

  const reloaded = readUserByEmailSync("disable@example.com");
  assert.ok(reloaded?.disabledAt);
  assert.equal(reloaded?.disabledReason, "policy violation");
});

test("user disable works without a reason", () => {
  createUserSync({ displayName: "No Reason", primaryEmail: "noreason@example.com" });

  const { code, stdout } = captureOutput(() =>
    runUserCommand("disable", ["--email", "noreason@example.com"], "json"),
  );

  assert.equal(code, 0);
  const payload = JSON.parse(stdout);
  assert.ok(payload.disabledAt);
  assert.equal(payload.disabledReason, null);

  const reloaded = readUserByEmailSync("noreason@example.com");
  assert.ok(reloaded?.disabledAt);
  assert.equal(reloaded?.disabledReason, undefined);
});

test("user enable clears disabledAt and disabledReason after a disable", () => {
  createUserSync({ displayName: "To Enable", primaryEmail: "enable@example.com" });
  captureOutput(() =>
    runUserCommand("disable", ["--email", "enable@example.com", "--reason", "temp"], "json"),
  );
  const disabled = readUserByEmailSync("enable@example.com");
  assert.ok(disabled?.disabledAt);
  assert.equal(disabled?.disabledReason, "temp");

  const { code, stdout } = captureOutput(() =>
    runUserCommand("enable", ["--email", "enable@example.com"], "json"),
  );

  assert.equal(code, 0);
  const payload = JSON.parse(stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.disabledAt, null);
  assert.equal(payload.disabledReason, null);

  const reloaded = readUserByEmailSync("enable@example.com");
  assert.equal(reloaded?.disabledAt, undefined);
  assert.equal(reloaded?.disabledReason, undefined);
});

test("user disable rejects an unknown email", () => {
  const { code, stderr } = captureOutput(() =>
    runUserCommand("disable", ["--email", "ghost@example.com"], "json"),
  );
  assert.equal(code, 1);
  assert.match(stderr, /no user|not found/i);
});

test("user enable rejects an unknown email", () => {
  const { code, stderr } = captureOutput(() =>
    runUserCommand("enable", ["--email", "ghost@example.com"], "json"),
  );
  assert.equal(code, 1);
  assert.match(stderr, /no user|not found/i);
});

test("user disable requires --email", () => {
  const { code, stderr } = captureOutput(() => runUserCommand("disable", [], "json"));
  assert.equal(code, 1);
  assert.match(stderr, /usage|--email/i);
});

test("user enable requires --email", () => {
  const { code, stderr } = captureOutput(() => runUserCommand("enable", [], "json"));
  assert.equal(code, 1);
  assert.match(stderr, /usage|--email/i);
});
