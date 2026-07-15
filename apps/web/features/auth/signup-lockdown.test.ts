import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCookieStore, mockHeaderStore } = vi.hoisted(() => ({
  mockCookieStore: {
    get: vi.fn(),
    set: vi.fn(),
  },
  mockHeaderStore: {
    get: vi.fn(),
  },
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => mockCookieStore),
  headers: vi.fn(async () => mockHeaderStore),
}));

import {
  SETUP_TOKEN_USED,
  createPasswordAuthIdentitySync,
  createUserPasswordSetupTokenSync,
  createUserSync,
  disableUserSync,
  generateUserPasswordSetupToken,
  getDatabase,
  markUserPasswordSetupTokenUsedSync,
  readPasswordAuthIdentityByEmailSync,
  readUserByEmailSync,
  readUserPasswordSetupTokenByHashSync,
} from "@agent-space/db";
import {
  completePasswordSetup,
  createSessionForGoogleLogin,
  hashPassword,
} from "./server-auth";
import {
  loginAction,
  registerAction,
  setupPasswordAction,
} from "./actions";

const SIGNUP_ENV = "PUBLIC_SELF_SERVICE_SIGNUP_ENABLED";
const REPO_OVERRIDE = "AGENT_SPACE_REPOSITORY_ENV_OVERRIDE";

let _originalSignup: string | undefined;
let _originalOverride: string | undefined;

beforeEach(() => {
  const db = getDatabase();
  db.exec("DELETE FROM user_password_setup_tokens");
  db.exec("DELETE FROM auth_identity");
  db.exec("DELETE FROM session");
  db.exec("DELETE FROM workspace_membership");
  db.exec("DELETE FROM workspace_snapshot");
  db.exec("DELETE FROM workspace");
  db.exec("DELETE FROM users");

  mockCookieStore.get.mockReset();
  mockCookieStore.set.mockReset();
  mockHeaderStore.get.mockReset();
  mockCookieStore.get.mockReturnValue(undefined);
  mockHeaderStore.get.mockReturnValue(undefined);

  _originalSignup = process.env[SIGNUP_ENV];
  _originalOverride = process.env[REPO_OVERRIDE];
  // process.env must win over any repository .env so tests are deterministic.
  process.env[REPO_OVERRIDE] = "0";
  process.env[SIGNUP_ENV] = "true";
});

function setSignupEnabled(enabled: boolean): void {
  process.env[SIGNUP_ENV] = enabled ? "true" : "false";
}

function makeFormData(entries: Record<string, string>): FormData {
  const formData = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    formData.set(key, value);
  }
  return formData;
}

describe("signup lockdown: register short-circuit", () => {
  it("registerAction returns SIGNUP_DISABLED and creates no user when self-service signup is disabled", async () => {
    setSignupEnabled(false);
    const email = "mina@example.com";

    const result = await registerAction(
      makeFormData({
        displayName: "Mina",
        email,
        password: "correct-horse-battery-staple",
      }),
    );

    expect(result).toEqual({ ok: false, error: "auth.signup_disabled" });
    expect(readUserByEmailSync(email)).toBeNull();
  });
});

describe("signup lockdown: disabled user login block", () => {
  it("loginAction rejects a disabled user with account_disabled even with a correct password", async () => {
    setSignupEnabled(true);
    const email = "disabled@example.com";
    const password = "correct-horse-battery-staple";
    const user = createUserSync({ displayName: "Disabled", primaryEmail: email });
    createPasswordAuthIdentitySync({
      userId: user.id,
      email,
      passwordHash: hashPassword(email, password),
    });
    disableUserSync(user.id, "operated lockdown");

    const result = await loginAction(makeFormData({ email, password }));

    expect(result).toEqual({ ok: false, error: "auth.account_disabled" });
  });
});

describe("signup lockdown: setupPasswordAction token validation", () => {
  it("sets the password, marks the token used, and creates a session on a valid token (works even when signup is disabled)", async () => {
    setSignupEnabled(false);
    const email = "setup@example.com";
    const password = "fresh-password-123";
    const user = createUserSync({ displayName: "Setup", primaryEmail: email });
    const { token, tokenHash } = generateUserPasswordSetupToken();
    createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });

    const result = await setupPasswordAction(
      makeFormData({ token, password, confirmPassword: password }),
    );

    expect(result).toEqual({ ok: true, redirectPath: "/" });

    const identity = readPasswordAuthIdentityByEmailSync(email);
    expect(identity).not.toBeNull();
    expect(identity?.passwordHash).toBe(hashPassword(email, password));

    const usedToken = readUserPasswordSetupTokenByHashSync(tokenHash);
    expect(usedToken?.used).toBe(SETUP_TOKEN_USED);
    expect(usedToken?.usedAt).toBeTruthy();
  });

  it("rejects a bogus token", async () => {
    const result = await setupPasswordAction(
      makeFormData({
        token: "setup_does-not-exist",
        password: "whatever-password",
        confirmPassword: "whatever-password",
      }),
    );
    expect(result).toEqual({ ok: false, error: "auth.setup_token_invalid" });
  });

  it("rejects an already-used token", async () => {
    const email = "used@example.com";
    const user = createUserSync({ displayName: "Used", primaryEmail: email });
    const { token, tokenHash } = generateUserPasswordSetupToken();
    const created = createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });
    markUserPasswordSetupTokenUsedSync(created.id);

    const result = await setupPasswordAction(
      makeFormData({
        token,
        password: "another-password",
        confirmPassword: "another-password",
      }),
    );
    expect(result).toEqual({ ok: false, error: "auth.setup_token_used" });
  });

  it("rejects an expired token", async () => {
    const email = "expired@example.com";
    const user = createUserSync({ displayName: "Expired", primaryEmail: email });
    const { token, tokenHash } = generateUserPasswordSetupToken();
    const past = new Date(Date.now() - 60_000).toISOString();
    createUserPasswordSetupTokenSync({ userId: user.id, tokenHash, expiresAt: past });

    const result = await setupPasswordAction(
      makeFormData({
        token,
        password: "another-password",
        confirmPassword: "another-password",
      }),
    );
    expect(result).toEqual({ ok: false, error: "auth.setup_token_expired" });
  });

  it("rejects mismatched passwords", async () => {
    const result = await setupPasswordAction(
      makeFormData({
        token: "setup_anything",
        password: "one-thing",
        confirmPassword: "another-thing",
      }),
    );
    expect(result).toEqual({ ok: false, error: "auth.setup_password_mismatch" });
  });

  it("completePasswordSetup rejects a disabled user and leaves the token unused", async () => {
    const email = "setupdisabled@example.com";
    const user = createUserSync({ displayName: "SetupDisabled", primaryEmail: email });
    disableUserSync(user.id);
    const { token, tokenHash } = generateUserPasswordSetupToken();
    createUserPasswordSetupTokenSync({ userId: user.id, tokenHash });

    await expect(
      completePasswordSetup({ token, password: "fresh-password-123" }),
    ).rejects.toThrow("auth.account_disabled");

    const stillUnused = readUserPasswordSetupTokenByHashSync(tokenHash);
    expect(stillUnused?.used).not.toBe(SETUP_TOKEN_USED);
  });
});

describe("signup lockdown: google registration short-circuit", () => {
  it("createSessionForGoogleLogin blocks new-account registration when signup is disabled", async () => {
    setSignupEnabled(false);

    await expect(
      createSessionForGoogleLogin({
        providerSubject: "google-new-123",
        email: "google-new@example.com",
        emailVerified: true,
        displayName: "Google New",
      }),
    ).rejects.toThrow("auth.signup_disabled");

    expect(readUserByEmailSync("google-new@example.com")).toBeNull();
  });
});
