"use client";

import { MarketingFooter } from "@/components/marketing-footer";
import { MarketingHeader } from "@/components/marketing-header";
import { WorkspaceShell } from "@/components/shell/workspace-shell";
import { useWindowTitle } from "@/components/shell/use-window-title";
import { SupportCenter } from "@/components/support/support-center";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";

export default function SupportPage() {
  const { data, isPending } = useAppSession();
  if (AUTH_ENABLED && isPending) return <p role="status" className="p-6">Loading support...</p>;
  if (AUTH_ENABLED && data?.user) {
    return (
      <WorkspaceShell>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <SupportCenter key={JSON.stringify([data.user.id, data.session.id])} user={data.user} />
        </div>
      </WorkspaceShell>
    );
  }
  return <GuestSupport />;
}

function GuestSupport() {
  useWindowTitle("Filestor - Support");
  return (
    <div className="flex h-dvh flex-col overflow-y-auto bg-bg-primary text-text-primary">
      <MarketingHeader />
      <main className="flex-1"><SupportCenter user={null} /></main>
      <div className="mx-auto w-full max-w-7xl px-4 pb-8 sm:px-6 lg:px-8"><MarketingFooter /></div>
    </div>
  );
}
