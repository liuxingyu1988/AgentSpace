import { afterEach, describe, expect, it } from "vitest";
import { isSelfServiceSignupEnabled } from "./server-env";

const KEY = "PUBLIC_SELF_SERVICE_SIGNUP_ENABLED";
const OVERRIDE_KEY = "AGENT_SPACE_REPOSITORY_ENV_OVERRIDE";

const originalSignup = process.env[KEY];
const originalOverride = process.env[OVERRIDE_KEY];

afterEach(() => {
  if (originalSignup === undefined) {
    delete process.env[KEY];
  } else {
    process.env[KEY] = originalSignup;
  }
  if (originalOverride === undefined) {
    delete process.env[OVERRIDE_KEY];
  } else {
    process.env[OVERRIDE_KEY] = originalOverride;
  }
});

// Force the runtime env to defer to process.env so the flag is read deterministically.
function preferProcessEnv(): void {
  process.env[OVERRIDE_KEY] = "0";
}

describe("isSelfServiceSignupEnabled", () => {
  it("defaults to true when the flag is unset", () => {
    preferProcessEnv();
    delete process.env[KEY];
    expect(isSelfServiceSignupEnabled()).toBe(true);
  });

  it("returns false when the flag is 'false' (case-insensitive)", () => {
    preferProcessEnv();
    process.env[KEY] = "False";
    expect(isSelfServiceSignupEnabled()).toBe(false);
  });

  it("returns false when the flag is '0'", () => {
    preferProcessEnv();
    process.env[KEY] = "0";
    expect(isSelfServiceSignupEnabled()).toBe(false);
  });

  it("returns true when the flag is 'true'", () => {
    preferProcessEnv();
    process.env[KEY] = "true";
    expect(isSelfServiceSignupEnabled()).toBe(true);
  });
});
