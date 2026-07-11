import { createHash, randomBytes } from "node:crypto";
import { getDatabase, randomLikeId } from "./database.ts";
import type { StoredUserPasswordSetupTokenRecord, UserPasswordSetupTokenUsed } from "./types.ts";

export type {
  CreatedUserPasswordSetupTokenRecord,
  StoredUserPasswordSetupTokenRecord,
  UserPasswordSetupTokenUsed,
} from "./types.ts";

/** Lifecycle marker: token has not been consumed yet. */
export const SETUP_TOKEN_UNUSED: UserPasswordSetupTokenUsed = 0;
/** Lifecycle marker: token was consumed to set a password. */
export const SETUP_TOKEN_USED: UserPasswordSetupTokenUsed = 1;
/** Lifecycle marker: token was administratively revoked before use. */
export const SETUP_TOKEN_REVOKED: UserPasswordSetupTokenUsed = 2;

/** Default lifetime of a setup token: 72 hours, per spec D4. */
export const DEFAULT_SETUP_TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

const SETUP_TOKEN_PREFIX = "setup_";

/** Hash a plaintext setup token with sha256 (hex). The hash is what we persist. */
export function hashUserPasswordSetupToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Generate a fresh plaintext token plus its sha256 hash. The plaintext is shown once. */
export function generateUserPasswordSetupToken(): { token: string; tokenHash: string } {
  const token = `${SETUP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return { token, tokenHash: hashUserPasswordSetupToken(token) };
}

export function createUserPasswordSetupTokenSync(input: {
  userId: string;
  tokenHash: string;
  expiresAt?: string;
}): StoredUserPasswordSetupTokenRecord {
  const db = getDatabase();
  const now = new Date();
  const id = `ust-${randomLikeId()}`;
  const expiresAt = input.expiresAt ?? new Date(now.getTime() + DEFAULT_SETUP_TOKEN_TTL_MS).toISOString();
  db.prepare(
    `INSERT INTO user_password_setup_tokens (id, user_id, token_hash, used, expires_at, created_at, used_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL)`,
  ).run(id, input.userId, input.tokenHash, SETUP_TOKEN_UNUSED, expiresAt, now.toISOString());

  return readUserPasswordSetupTokenByHashSync(input.tokenHash)!;
}

export function readUserPasswordSetupTokenByHashSync(
  tokenHash: string,
): StoredUserPasswordSetupTokenRecord | null {
  const db = getDatabase();
  const row = db.prepare(
    `SELECT
      id,
      user_id AS userId,
      token_hash AS tokenHash,
      used,
      expires_at AS expiresAt,
      created_at AS createdAt,
      used_at AS usedAt
     FROM user_password_setup_tokens
     WHERE token_hash = ?`,
  ).get(tokenHash) as Record<string, unknown> | undefined;

  return row ? mapStoredUserPasswordSetupTokenRecord(row) : null;
}

/**
 * Mark a token as consumed. Idempotent guard: only transitions tokens that are
 * still unused, so calling it again on an already-used (or revoked) token is a
 * no-op and will not clobber the original used_at timestamp. Returns true when
 * a row was transitioned, false when nothing matched.
 */
export function markUserPasswordSetupTokenUsedSync(id: string): boolean {
  const db = getDatabase();
  const now = new Date().toISOString();
  const result = db.prepare(
    `UPDATE user_password_setup_tokens
     SET used = ?, used_at = ?
     WHERE id = ? AND used = ?`,
  ).run(SETUP_TOKEN_USED, now, id, SETUP_TOKEN_UNUSED);

  return Number(result.changes) > 0;
}

/**
 * Revoke every still-unused token for a user (e.g. before issuing a fresh one).
 * Stamps used_at so the revocation time is auditable. Returns the number of
 * tokens revoked. Already-used and other-user tokens are left untouched.
 */
export function revokeAllUnusedSetupTokensForUserSync(userId: string): number {
  const db = getDatabase();
  const now = new Date().toISOString();
  const result = db.prepare(
    `UPDATE user_password_setup_tokens
     SET used = ?, used_at = ?
     WHERE user_id = ? AND used = ?`,
  ).run(SETUP_TOKEN_REVOKED, now, userId, SETUP_TOKEN_UNUSED);

  return Number(result.changes);
}

function isUserPasswordSetupTokenUsed(value: number): value is UserPasswordSetupTokenUsed {
  return value === SETUP_TOKEN_UNUSED || value === SETUP_TOKEN_USED || value === SETUP_TOKEN_REVOKED;
}

function mapStoredUserPasswordSetupTokenRecord(
  value: Record<string, unknown>,
): StoredUserPasswordSetupTokenRecord | null {
  if (
    typeof value.id !== "string" ||
    typeof value.userId !== "string" ||
    typeof value.tokenHash !== "string" ||
    typeof value.used !== "number" ||
    !isUserPasswordSetupTokenUsed(value.used) ||
    typeof value.expiresAt !== "string" ||
    typeof value.createdAt !== "string"
  ) {
    return null;
  }

  return {
    id: value.id,
    userId: value.userId,
    tokenHash: value.tokenHash,
    used: value.used,
    expiresAt: value.expiresAt,
    createdAt: value.createdAt,
    usedAt: typeof value.usedAt === "string" ? value.usedAt : undefined,
  };
}
