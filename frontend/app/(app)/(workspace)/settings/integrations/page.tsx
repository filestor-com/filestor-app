"use client";

import { useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GitHubIntegrationPanel } from "@/components/integrations/github-integration-panel";
import { INTEGRATIONS_PATH } from "@/components/integrations/github-account-detail";
import { useGitHubAccounts } from "@/components/integrations/use-github-accounts";
import { useGitHubConnect } from "@/components/integrations/use-github-connect";

/** Settings → Integrations (docs/design/board-github.md § G1 contract). A
 *  return from GitHub carries `githubFlow`; the wizard reads its status. */
export default function IntegrationsPage() {
  const router = useRouter();
  const flowId = useSearchParams().get("githubFlow");
  const onFlowHandled = useCallback(() => router.replace(INTEGRATIONS_PATH), [router]);
  const accounts = useGitHubAccounts();
  const connect = useGitHubConnect(flowId, { onFlowHandled });
  return <GitHubIntegrationPanel accounts={accounts} connect={connect} />;
}
