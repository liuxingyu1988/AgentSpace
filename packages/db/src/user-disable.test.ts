import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, beforeEach } from "node:test";
import { createUserSync, disableUserSync, enableUserSync, readUserSync } from "./user-auth.ts";
import { getDatabase } from "./database.ts";

const originalCwd = process.cwd();
const tempRoot = mkdtempSync(join(tmpdir(), "agent-space-user-disable-"));

before(() => {
  writeFileSync(join(tempRoot, "Target.md"), "# test\n");
  mkdirSync(join(tempRoot, "data"), { recursive: true });
  process.chdir(tempRoot);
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

test.after(() => {
  process.chdir(originalCwd);
});

test("disableUserSync stamps disabledAt and stores the reason", () => {
  const user = createUserSync({ displayName: "Alice", primaryEmail: "alice@example.com" });

  disableUserSync(user.id, "left the company");

  const after = readUserSync(user.id);
  assert.ok(typeof after?.disabledAt === "string");
  assert.equal(after?.disabledReason, "left the company");
});

test("disableUserSync works without a reason", () => {
  const user = createUserSync({ displayName: "Bob", primaryEmail: "bob@example.com" });

  disableUserSync(user.id);

  const after = readUserSync(user.id);
  assert.ok(typeof after?.disabledAt === "string");
  assert.equal(after?.disabledReason, undefined);
});

test("enableUserSync clears disabledAt and disabledReason", () => {
  const user = createUserSync({ displayName: "Carol", primaryEmail: "carol@example.com" });
  disableUserSync(user.id, "temporary suspension");
  assert.ok(readUserSync(user.id)?.disabledAt);

  enableUserSync(user.id);

  const after = readUserSync(user.id);
  assert.equal(after?.disabledAt, undefined);
  assert.equal(after?.disabledReason, undefined);
});

test("disableUserSync is idempotent and refreshes disabledAt on repeat calls", () => {
  const user = createUserSync({ displayName: "Dan", primaryEmail: "dan@example.com" });

  disableUserSync(user.id, "first");
  const first = readUserSync(user.id);
  assert.equal(first?.disabledReason, "first");

  disableUserSync(user.id, "second");
  const second = readUserSync(user.id);
  assert.equal(second?.disabledReason, "second");
  assert.ok(typeof second?.disabledAt === "string");
});
