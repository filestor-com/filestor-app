"use client";

import { useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { GitHubAccountDetail, INTEGRATIONS_PATH } from "@/components/integrations/github-account-detail";
import { useGitHubAccount } from "@/components/integrations/use-github-account";

/** One connected GitHub account (docs/design/board-github.md § Postgrip UI
 *  acceptance). Keyed by the account, so another account starts fresh. */
export default function GitHubAccountPage() {
  const { accountId } = useParams<{ accountId: string }>();
  return <GitHubAccountView key={accountId} accountId={accountId} />;
}

function GitHubAccountView({ accountId }: { accountId: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"general" | "repositories">("general");
  const model = useGitHubAccount(accountId, { repositoriesEnabled: tab === "repositories", onDisconnected: () => router.replace(INTEGRATIONS_PATH) });
  return <GitHubAccountDetail model={model} tab={tab} onTabChange={setTab} />;
}
