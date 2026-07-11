import { readEffectiveRuntimeEnv } from "@agent-space/db";

export function readServerEnvValue(name: string): string | undefined {
  const value = readEffectiveRuntimeEnv()[name]?.trim();
  return value || undefined;
}

const PUBLIC_SELF_SERVICE_SIGNUP_ENV = "PUBLIC_SELF_SERVICE_SIGNUP_ENABLED";

/**
 * Whether self-service signup is open (register page, Google signup, and
 * join-by-code account creation). Defaults to true so dev/demo/e2e keep working;
 * private/operated deployments set PUBLIC_SELF_SERVICE_SIGNUP_ENABLED=false to
 * close every self-service channel, leaving CLI provisioning as the only entry.
 */
export function isSelfServiceSignupEnabled(): boolean {
  const value = readServerEnvValue(PUBLIC_SELF_SERVICE_SIGNUP_ENV)?.toLowerCase();
  if (value === "false" || value === "0") {
    return false;
  }
  return true;
}
