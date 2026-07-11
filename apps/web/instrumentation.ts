export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") {
    return;
  }

  const { loadRepositoryEnvIntoProcess } = await import("../../packages/db/src/repository-env.ts");
  loadRepositoryEnvIntoProcess({
    override: process.env.AGENT_SPACE_REPOSITORY_ENV_OVERRIDE !== "0",
  });

  const { isSelfServiceSignupEnabled } = await import("./features/auth/server-env.ts");
  console.log(
    `[startup] public self-service signup: ${isSelfServiceSignupEnabled() ? "enabled" : "disabled"}`,
  );
}
