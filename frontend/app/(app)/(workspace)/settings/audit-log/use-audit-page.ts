"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HOME_PATH } from "@/lib/landing";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import type { AuditEvent } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";
import { canReadAuditLog, effectiveWorkspaceRole } from "@/lib/permissions";

const PAGE_SIZE = 50;

export function useAuditPage() {
  const { audit } = useAdminActions();
  const router = useRouter();
  const appSession = useAppSession();
  const { data: session, isPending } = appSession;
  const [rows, setRows] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionFilter, setActionFilter] = useState("");
  // Each cursor is a (createdAt, id) pair so a tie at the page boundary
  // can't duplicate or skip rows. Stored as a stack of past cursors so
  // Previous walks back through pages.
  const [pageCursors, setPageCursors] = useState<Array<{ before: string; beforeId: string }>>([]);

  // The looked-up workspace role only: an unresolved base `admin` never
  // requests the log (docs/design/role-resolved-least-privilege.md).
  const canRead = canReadAuditLog(effectiveWorkspaceRole(appSession));

  // The dev auth bypass has no Better Auth session for this page. Signed-out
  // visitors never get here: the workspace shell sends them to login first
  // (docs/design/ui-refresh.md Appendix A, Session).
  useEffect(() => {
    if (!AUTH_ENABLED) router.replace(HOME_PATH);
  }, [router]);

  const load = useCallback(
    async (params: { action?: string; before?: string; beforeId?: string } = {}) => {
      setLoading(true);
      setError(null);
      try {
        const res = await audit.list({
          action: params.action || undefined,
          before: params.before,
          beforeId: params.beforeId,
          limit: PAGE_SIZE,
        });
        setRows(res.rows);
        setTotal(res.total);
      } catch (err) {
        setError((err as Error).message ?? "Couldn't load audit log");
      } finally {
        setLoading(false);
      }
    },
    [audit],
  );

  useEffect(() => {
    if (!session?.user?.id || !canRead) return;
    void load({ action: actionFilter });
    setPageCursors([]);
  }, [session?.user?.id, canRead, actionFilter, load]);

  const previousPage = () => {
    const newCursors = pageCursors.slice(0, -1);
    setPageCursors(newCursors);
    const cursor = newCursors[newCursors.length - 1];
    void load({
      action: actionFilter,
      before: cursor?.before,
      beforeId: cursor?.beforeId,
    });
  };
  const nextPage = () => {
    const last = rows[rows.length - 1];
    if (!last) return;
    const cursor = { before: last.createdAt, beforeId: last.id };
    setPageCursors([...pageCursors, cursor]);
    void load({
      action: actionFilter,
      before: cursor.before,
      beforeId: cursor.beforeId,
    });
  };

  return { session, isPending, rows, total, loading, error, actionFilter, setActionFilter, canRead, previousPage, nextPage, canGoBack: pageCursors.length > 0, canGoNext: rows.length >= PAGE_SIZE };
}
