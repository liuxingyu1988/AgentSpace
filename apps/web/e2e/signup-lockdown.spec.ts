/**
 * T7 · E2E complete operator flow for the signup lockdown feature.
 *
 * These specs exercise the full CLI -> DB -> web server -> browser chain that
 * private/operated deployments rely on: accounts are provisioned through the
 * `agent-space user` CLI, users set a password via a one-time setup link, and
 * login / disable / enable all flow back through the web app.
 *
 * Env prerequisite: run this spec with the e2e server launched under
 *   PUBLIC_SELF_SERVICE_SIGNUP_ENABLED=false
 * (the operated-deployment state). Scenarios 1/3/4 exercise the CLI +
 * setup-link + login paths, which are independent of the self-service switch;
 * scenario 2 asserts the switch closes the register UI. When the switch is left
 * enabled (the default e2e suite used by smoke/workspace-navigation), the whole
 * describe is skipped rather than failing, so this spec can ship alongside the
 * others and be opted into explicitly:
 *
 *   PUBLIC_SELF_SERVICE_SIGNUP_ENABLED=false \
 *     npx playwright test e2e/signup-lockdown.spec.ts
 *
 * The register server-action gate (auth.signup_disabled) is covered by the
 * vitest suite (features/auth/signup-lockdown.test.ts); scenario 2 here covers
 * the user-visible UI lockdown.
 */
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import {
  createWorkspaceSync,
  createUserSync,
  readEffectiveRuntimeEnv,
} from "../../../packages/db/src/index.ts";

const E2E_PASSWORD = "E2e-Setup-Pass-123!";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..", "..", "..");
const cliEntry = join(repoRoot, "apps", "cli", "src", "index.ts");

function e2eBaseUrl(): string {
  return process.env.PLAYWRIGHT_BASE_URL?.trim()
    || `http://127.0.0.1:${process.env.PORT ?? 3000}`;
}

function isSignupDisabled(): boolean {
  const value = readEffectiveRuntimeEnv().PUBLIC_SELF_SERVICE_SIGNUP_ENABLED?.toLowerCase();
  return value === "false" || value === "0";
}

function uniqueSuffix(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

interface CliUserResult {
  ok: boolean;
  user?: { id: string; email: string; displayName: string };
  workspace?: { id: string; role: string } | null;
  setupLink?: string;
  expiresAt?: string;
  disabledAt?: string | null;
  disabledReason?: string | null;
}

/**
 * Spawn the real `agent-space user` CLI binary against the same test database
 * the e2e server uses (AGENT_SPACE_TEST_DATABASE_URL is inherited from the
 * Playwright process env). AGENT_SPACE_APP_URL is forced to the e2e base URL so
 * the emitted setup links point at the server under test, not the dev server.
 */
function runCliUser(subcommand: string, args: string[]): CliUserResult {
  const env = {
    ...process.env,
    AGENT_SPACE_APP_URL: e2eBaseUrl(),
  };
  const stdout = execFileSync(
    process.execPath,
    ["--experimental-strip-types", cliEntry, "user", subcommand, ...args, "--json"],
    { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  return JSON.parse(stdout) as CliUserResult;
}

function seedOwnedWorkspace(suffix: string): { slug: string; id: string } {
  const owner = createUserSync({
    displayName: `Owner ${suffix}`,
    primaryEmail: `owner-${suffix}@e2e.test`,
  });
  const workspace = createWorkspaceSync({
    createdBy: owner.id,
    name: `Signup Lockdown WS ${suffix}`,
    slug: `signup-lockdown-${suffix}`,
  });
  return { slug: workspace.slug, id: workspace.id };
}

async function fillSetupPassword(page: Page, password: string): Promise<void> {
  await page.locator('input[name="password"]').fill(password);
  await page.locator('input[name="confirmPassword"]').fill(password);
  await page.locator("form button[type='submit']").click();
}

async function loginViaForm(page: Page, email: string, password: string): Promise<void> {
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator("form button[type='submit']").click();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const suite = isSignupDisabled() ? test.describe : test.describe.skip;

suite("signup lockdown operator flow", () => {
  test("user create -> setup link -> set password -> workspace login", async ({ page }) => {
    const suffix = uniqueSuffix();
    const workspace = seedOwnedWorkspace(suffix);
    const email = `member-${suffix}@e2e.test`;

    const created = runCliUser("create", [
      "--email", email,
      "--name", `E2E Member ${suffix}`,
      "--workspace", workspace.slug,
      "--role", "member",
    ]);
    expect(created.ok).toBe(true);
    expect(created.setupLink).toBeTruthy();
    expect(created.workspace?.role).toBe("member");

    // Open the one-time setup link and set a password.
    await page.goto(created.setupLink!);
    await expect(page.getByRole("heading", { name: /设置你的登录密码|Set your sign-in password/i })).toBeVisible();
    await fillSetupPassword(page, E2E_PASSWORD);

    // Setup completes login and drops the user into the provisioned workspace.
    await expect(page).toHaveURL(new RegExp(`/w/${escapeRegExp(workspace.slug)}/im(?:\\?.*)?$`));
    await expect(page.locator(".workspace-layout")).toBeVisible();

    // The password must also work for a fresh sign-in (not only the setup auto-login).
    await page.context().clearCookies();
    await page.goto("/");
    await loginViaForm(page, email, E2E_PASSWORD);
    await expect(page).toHaveURL(new RegExp(`/w/${escapeRegExp(workspace.slug)}/im(?:\\?.*)?$`));
    await expect(page.locator(".workspace-layout")).toBeVisible();
  });

  test("signup disabled hides register UI", async ({ page }) => {
    await page.goto("/");

    // No self-service register form (displayName field only exists on the register form).
    await expect(page.locator('input[name="displayName"]')).toHaveCount(0);
    // No Google self-service sign-in either.
    await expect(page.locator(".auth-google-button")).toHaveCount(0);

    // Login channel stays open.
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator('input[name="password"]')).toBeVisible();
  });

  test("user disable blocks login and invalidates session; enable restores login", async ({ page }) => {
    const suffix = uniqueSuffix();
    const workspace = seedOwnedWorkspace(suffix);
    const email = `member-${suffix}@e2e.test`;

    const created = runCliUser("create", [
      "--email", email,
      "--name", `E2E Disable ${suffix}`,
      "--workspace", workspace.slug,
      "--role", "member",
    ]);

    // Establish a live session via the setup link.
    await page.goto(created.setupLink!);
    await fillSetupPassword(page, E2E_PASSWORD);
    await expect(page.locator(".workspace-layout")).toBeVisible();

    // Disable the user. The existing session must be invalidated on the next request.
    runCliUser("disable", ["--email", email, "--reason", "e2e disable test"]);
    await page.goto("/");
    await expect(page.locator('input[name="email"]')).toBeVisible();
    await expect(page.locator(".workspace-layout")).toHaveCount(0);

    // Login attempt while disabled must fail with the disabled-account message.
    await loginViaForm(page, email, E2E_PASSWORD);
    await expect(page.getByText(/账号已被停用|account has been disabled/i)).toBeVisible();
    await expect(page.locator(".workspace-layout")).toHaveCount(0);

    // Re-enable and confirm login is restored.
    runCliUser("enable", ["--email", email]);
    await loginViaForm(page, email, E2E_PASSWORD);
    await expect(page).toHaveURL(new RegExp(`/w/${escapeRegExp(workspace.slug)}/im(?:\\?.*)?$`));
    await expect(page.locator(".workspace-layout")).toBeVisible();
  });

  test("user resend-setup-link revokes the old link and issues a working one", async ({ page }) => {
    const suffix = uniqueSuffix();
    const workspace = seedOwnedWorkspace(suffix);
    const email = `member-${suffix}@e2e.test`;

    const created = runCliUser("create", [
      "--email", email,
      "--name", `E2E Resend ${suffix}`,
      "--workspace", workspace.slug,
      "--role", "member",
    ]);
    const oldLink = created.setupLink!;
    expect(oldLink).toBeTruthy();

    // Resending revokes every prior unused token for the user and issues a new one.
    const resent = runCliUser("resend-setup-link", ["--email", email]);
    expect(resent.ok).toBe(true);
    expect(resent.setupLink).toBeTruthy();
    expect(resent.setupLink).not.toBe(oldLink);

    // The old link is now invalid (revoked).
    await page.goto(oldLink);
    await expect(page.getByRole("heading", { name: /链接已失效|This link is no longer valid/i })).toBeVisible();
    await expect(page.locator('input[name="password"]')).toHaveCount(0);

    // The new link works and completes setup.
    await page.goto(resent.setupLink!);
    await expect(page.getByRole("heading", { name: /设置你的登录密码|Set your sign-in password/i })).toBeVisible();
    await fillSetupPassword(page, E2E_PASSWORD);
    await expect(page).toHaveURL(new RegExp(`/w/${escapeRegExp(workspace.slug)}/im(?:\\?.*)?$`));
    await expect(page.locator(".workspace-layout")).toBeVisible();
  });
});
