"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { HOME_PATH } from "@/lib/landing";
import { ActionApprovalsCard } from "@/components/account/action-approvals-card";
import { ApiTokensCard } from "@/components/account/api-tokens-card";
import { useActionApprovals } from "@/components/account/use-action-approvals";
import { PageHeader } from "@/components/shell/page-header";

export default function ApiTokensPage() {
  const router = useRouter();
  const { data: session, isPending } = useAppSession();
  const approvals = useActionApprovals();

  useEffect(() => {
    if (!AUTH_ENABLED) router.replace(HOME_PATH);
  }, [router]);

  if (!AUTH_ENABLED || isPending || !session?.user) {
    return <div role="status" className="flex min-h-48 items-center justify-center text-text-secondary">Loading API tokens…</div>;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="API Tokens" meta="Manage access for your AI agents and scripts." />
      <ActionApprovalsCard model={approvals} />
      <ApiTokensCard
        owner={{
          userId: session.user.id,
          sessionId: session.session?.id ?? null,
          activeOrganizationId: session.session?.activeOrganizationId ?? null,
        }}
        arrivalSettled={!approvals.loading}
      />
    </div>
  );
}
