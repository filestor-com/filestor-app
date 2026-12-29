"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useWorkspaceIdentity } from "@/lib/hooks";

export function IssueBoundary({ children }: { children: React.ReactNode }) {
  const identity = useWorkspaceIdentity();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!identity.userId || !identity.role) return <p role="status">Loading workspace…</p>;
  if (pathname === "/issues" && params.has("root")) {
    return <div key={JSON.stringify(identity)} className="flex h-full min-w-0 flex-1 flex-col">{children}</div>;
  }
  return <div key={JSON.stringify(identity)} data-issue-scroll className="min-h-0 min-w-0 flex-1 overflow-auto">
    <div className="mx-auto max-w-screen-xl space-y-5 p-4 text-control text-text-primary md:p-7">{children}</div>
  </div>;
}
