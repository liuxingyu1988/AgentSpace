import {
  SETUP_TOKEN_UNUSED,
  hashUserPasswordSetupToken,
  readUserPasswordSetupTokenByHashSync,
} from "@agent-space/db";
import { SetupPasswordScreen, type SetupTokenStatus } from "@/features/auth/setup-password-screen";

export const dynamic = "force-dynamic";

export default async function SetupPasswordPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolved = (await searchParams) ?? {};
  const token = typeof resolved.token === "string" ? resolved.token.trim() : "";

  const status: SetupTokenStatus = resolveSetupTokenStatus(token);

  return <SetupPasswordScreen token={token} status={status} />;
}

/**
 * Pre-validates the one-time setup token so an invalid/expired/used link shows
 * the "link no longer valid" state instead of the password form. The submit
 * action re-validates (and consumes) the token to close any race between page
 * load and submission.
 */
function resolveSetupTokenStatus(token: string): SetupTokenStatus {
  if (!token) {
    return "invalid";
  }
  const tokenHash = hashUserPasswordSetupToken(token);
  const record = readUserPasswordSetupTokenByHashSync(tokenHash);
  if (!record) {
    return "invalid";
  }
  if (record.used !== SETUP_TOKEN_UNUSED) {
    return "invalid";
  }
  if (new Date(record.expiresAt).getTime() <= Date.now()) {
    return "invalid";
  }
  return "valid";
}
