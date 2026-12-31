import { cx, focusRing } from "@/components/ui/styles";
import type { AdminUserCounts } from "@/lib/api";
import { useUserList } from "./use-user-list";

const metrics = [
  ["total", "All users"],
  ["withWorkspace", "With a workspace"],
  ["withoutWorkspace", "Without a workspace"],
] as const;

const button = cx("min-h-11 rounded-[var(--radius-button)] border border-border bg-bg-primary px-3 text-sm font-medium hover:bg-bg-hover disabled:opacity-50", focusRing);

export function UserList({ counts }: { counts: AdminUserCounts }) {
  const { state, filter, page, selectFilter, retry, previous, next, canGoBack, canGoForward } = useUserList();

  return (
    <>
      <div role="group" aria-label="Filter users" className="grid gap-3 sm:grid-cols-3">
        {metrics.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={key === filter}
            onClick={() => selectFilter(key)}
            className={cx(
              "rounded-[var(--radius-panel)] border p-4 text-left",
              key === filter ? "border-accent bg-bg-selected text-text-on-selected" : "border-border bg-bg-primary hover:bg-bg-hover",
              focusRing,
            )}
          >
            <span className={cx("block text-sm", key !== filter && "text-text-secondary")}>{label}</span>
            <span className="mt-2 block text-2xl font-medium tabular-nums">{counts[key].toLocaleString("en-US")}</span>
          </button>
        ))}
      </div>
      <div className="mt-5 text-sm">
        {state.status === "loading" && <p role="status" className="text-text-secondary">Loading users…</p>}
        {state.status === "error" && (
          <div className="flex flex-wrap items-center gap-3">
            <p role="alert" className="text-danger">Couldn’t load users.</p>
            <button type="button" className={button} onClick={retry}>Retry</button>
          </div>
        )}
        {state.status === "ready" && (state.data.users.length === 0 ? (
          <p role="status" className="text-text-secondary">No users found.</p>
        ) : (
          <table className="w-full table-fixed text-left">
            <caption className="sr-only">Users, page {page}</caption>
            <thead className="text-xs text-text-secondary">
              <tr>
                <th scope="col" className="pb-2 font-medium">Account</th>
                <th scope="col" className="w-24 pb-2 text-right font-medium">Workspaces</th>
              </tr>
            </thead>
            <tbody>
              {state.data.users.map(({ name, email, workspaceCount }) => (
                <tr key={email} className="border-t border-border">
                  <td className="py-3 pr-2 [overflow-wrap:anywhere]">
                    <div className="font-medium">{name}</div>
                    <div className="text-text-secondary">{email}</div>
                  </td>
                  <td className="py-3 text-right tabular-nums">{workspaceCount.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
      </div>
      {(page > 1 || canGoForward) && (
        <nav aria-label="User pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <button type="button" className={button} disabled={!canGoBack} onClick={previous}>Previous</button>
          <span className="text-sm text-text-secondary">Page {page}</span>
          <button type="button" className={button} disabled={!canGoForward} onClick={next}>Next</button>
        </nav>
      )}
    </>
  );
}
