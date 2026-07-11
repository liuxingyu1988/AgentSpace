import { redirect } from "next/navigation";
import { AuthScreen } from "@/features/auth/auth-screen";
import { buildGoogleStartUrl, readPublicAppUrl } from "@/features/auth/public-app-url";
import { isSelfServiceSignupEnabled } from "@/features/auth/server-env";
import { getCurrentWorkspaceContext } from "@/features/auth/server-workspace";
import { hasRegisteredUsersSync } from "@/features/auth/server-auth";
import { buildWorkspacePath } from "@/features/auth/workspace-paths";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const resolvedSearchParams = (await searchParams) ?? {};
  const workspaceContext = await getCurrentWorkspaceContext();
  if (workspaceContext) {
    redirect(buildWorkspacePath(workspaceContext.currentWorkspace.slug, "/im"));
  }

  const authError = typeof resolvedSearchParams.authError === "string" ? resolvedSearchParams.authError : undefined;
  const workspaceJoinCode = typeof resolvedSearchParams.joinCode === "string" ? resolvedSearchParams.joinCode : undefined;
  return (
    <AuthScreen
      googleStartUrl={buildGoogleStartUrl(readPublicAppUrl())}
      hasUsers={hasRegisteredUsersSync()}
      initialError={authError}
      initialWorkspaceJoinCode={workspaceJoinCode}
      selfServiceSignupEnabled={isSelfServiceSignupEnabled()}
    />
  );
}
