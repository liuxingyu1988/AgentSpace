import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { before, beforeEach } from "node:test";
import {
  createUserPasswordSetupTokenSync,
  generateUserPasswordSetupToken,
  hashUserPasswordSetupToken,
  markUserPasswordSetupTokenUsedSync,
  readUserPasswordSetupTokenByHashSync,
  revokeAllUnusedSetupTokensForUserSync,
  SETUP_TOKEN_REVOKED,
  SETUP_TOKEN_UNUSED,
  SETUP_TOKEN_USED,
  type StoredUserPasswordSetupTokenRecord,
} from "./user-password-setup-tokens.ts";
import { createUserSync, readUserSync } from "./user-auth.ts";
import { getDatabase } from "./database.ts";

const originalCwd = process.cwd();
const tempRoot = mkdtempSync(join(tmpdir(), "agent-space-setup-tokens-"));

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

test("generateUserPasswordSetupToken produces a 256-bit base64url token and a sha256 hash", () => {
  const { token, tokenHash } = generateUserPasswordSetupToken();
  assert.ok(token.startsWith("setup_"));
  // 32 bytes -> 43 base64url chars, plus the "setup_" prefix
  assert.equal(token.length, "setup_".length + 43);
  assert.equal(tokenHash, hashUserPasswordSetupToken(token));
  assert.equal(tokenHash.length, 64); // sha256 hex
  // tokens are unique
  const second = generateUserPasswordSetupToken();
  assert.notEqual(token, second.token);
});

test("createUserPasswordSetupTokenSync stores a token that can be read back by hash", () => {
  const user = createUserSync({ displayName: "Alice", primaryEmail: "alice@example.com" });
  const { token, tokenHash } = generateUserPasswordSetupToken();

  const created = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });
  assert.equal(created.userId, user.id);
  assert.equal(created.tokenHash, tokenHash);
  assert.equal(created.used, SETUP_TOKEN_UNUSED);
  assert.equal(created.usedAt, undefined);
  assert.ok(new Date(created.expiresAt).getTime() > Date.now());

  const read = readUserPasswordSetupTokenByHashSync(tokenHash);
  assert.deepEqual(read, created);
  // unknown hash returns null
  assert.equal(readUserPasswordSetupTokenByHashSync(hashUserPasswordSetupToken("setup_does-not-exist")), null);
});

test("createUserPasswordSetupTokenSync honours a custom expiresAt", () => {
  const user = createUserSync({ displayName: "Bob", primaryEmail: "bob@example.com" });
  const { tokenHash } = generateUserPasswordSetupToken();
  const expiresAt = new Date(Date.now() + 60 * 1000).toISOString();

  const created = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash, expiresAt });
  assert.equal(created.expiresAt, expiresAt);
});

test("markUserPasswordSetupTokenUsedSync flips unused to used and records usedAt", () => {
  const user = createUserSync({ displayName: "Carol", primaryEmail: "carol@example.com" });
  const { tokenHash } = generateUserPasswordSetupToken();
  const created = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });

  const changed = markUserPasswordSetupTokenUsedSync(created.id);
  assert.equal(changed, true);

  const after = readUserPasswordSetupTokenByHashSync(tokenHash) as StoredUserPasswordSetupTokenRecord;
  assert.equal(after.used, SETUP_TOKEN_USED);
  assert.ok(typeof after.usedAt === "string");
});

test("markUserPasswordSetupTokenUsedSync is a no-op on an already-used token", () => {
  const user = createUserSync({ displayName: "Dan", primaryEmail: "dan@example.com" });
  const { tokenHash } = generateUserPasswordSetupToken();
  const created = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });

  assert.equal(markUserPasswordSetupTokenUsedSync(created.id), true);
  // second mark targets only unused rows, so it changes nothing
  assert.equal(markUserPasswordSetupTokenUsedSync(created.id), false);
});

test("revokeAllUnusedSetupTokensForUserSync revokes every unused token for the user and returns the count", () => {
  const user = createUserSync({ displayName: "Eve", primaryEmail: "eve@example.com" });
  const other = createUserSync({ displayName: "Frank", primaryEmail: "frank@example.com" });

  const a = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash: generateUserPasswordSetupToken().tokenHash });
  const b = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash: generateUserPasswordSetupToken().tokenHash });
  const c = createUserPasswordSetupTokenSync({ userId: other.id, tokenHash: generateUserPasswordSetupToken().tokenHash });
  // mark one of user's tokens used first - it must NOT be revoked
  markUserPasswordSetupTokenUsedSync(a.id);

  const revokedCount = revokeAllUnusedSetupTokensForUserSync(user.id);
  assert.equal(revokedCount, 1); // only b was unused for user

  const bAfter = readUserPasswordSetupTokenByHashSync(b.tokenHash) as StoredUserPasswordSetupTokenRecord;
  assert.equal(bAfter.used, SETUP_TOKEN_REVOKED);
  assert.ok(typeof bAfter.usedAt === "string");

  // the used token is untouched
  const aAfter = readUserPasswordSetupTokenByHashSync(a.tokenHash) as StoredUserPasswordSetupTokenRecord;
  assert.equal(aAfter.used, SETUP_TOKEN_USED);

  // other user's token is untouched
  const cAfter = readUserPasswordSetupTokenByHashSync(c.tokenHash) as StoredUserPasswordSetupTokenRecord;
  assert.equal(cAfter.used, SETUP_TOKEN_UNUSED);
});

test("readUserSync exposes disabledAt and disabledReason", () => {
  const user = createUserSync({ displayName: "Grace", primaryEmail: "grace@example.com" });
  const fresh = readUserSync(user.id);
  assert.equal(fresh?.disabledAt, undefined);
  assert.equal(fresh?.disabledReason, undefined);
});
