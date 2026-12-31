"use client";

import { RefreshCw } from "lucide-react";
import { cx, focusRing } from "@/components/ui/styles";
import { UserList } from "./user-list";
import { useUserCounts } from "./use-user-counts";

export default function AdminUsersPage() {
  const { state, refresh } = useUserCounts();

  return (
    <section className="rounded-[var(--radius-panel)] border border-border bg-bg-secondary p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-text-primary">Users</h2>
        <button
          type="button"
          onClick={refresh}
          disabled={state.status === "loading"}
          className={cx("inline-flex min-h-11 items-center gap-2 rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 text-sm font-medium hover:bg-bg-hover disabled:opacity-60", focusRing)}
        >
          <RefreshCw size={14} aria-hidden />
          {state.status === "error" ? "Retry" : "Refresh"}
        </button>
      </div>
      <p className="mt-1 text-sm text-text-secondary">Each account counts once, even if it belongs to multiple workspaces.</p>
      <div className="mt-5">
        {state.status === "loading" && <p role="status" className="text-sm text-text-secondary">Loading user counts…</p>}
        {state.status === "error" && <p role="alert" className="text-sm text-danger">Couldn’t load user counts.</p>}
        {state.status === "ready" && <UserList counts={state.counts} />}
      </div>
    </section>
  );
}
