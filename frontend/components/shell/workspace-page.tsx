import type { ReactNode } from "react";

/** The shell clips its main pane. Keep the page scrollable inside it. */
export function WorkspacePage({ children }: { children: ReactNode }) {
  return <div data-workspace-scroll className="min-h-0 min-w-0 flex-1 overflow-auto">
    <div className="mx-auto max-w-screen-xl space-y-5 p-4 text-control text-text-primary md:p-7">{children}</div>
  </div>;
}
