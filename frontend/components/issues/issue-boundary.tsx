"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { WorkspacePage } from "@/components/shell/workspace-page";
import { useWorkspaceIdentity } from "@/lib/hooks";

export function IssueBoundary({ children }: { children: React.ReactNode }) {
  const identity = useWorkspaceIdentity();
  const pathname = usePathname();
  const params = useSearchParams();
  if (!identity.userId || !identity.role) return <p role="status">Loading workspace…</p>;
  if (pathname === "/issues" && params.has("root")) {
    return <div key={JSON.stringify(identity)} className="flex h-full min-w-0 flex-1 flex-col">{children}</div>;
  }
  return <WorkspacePage key={JSON.stringify(identity)}>{children}</WorkspacePage>;
}
