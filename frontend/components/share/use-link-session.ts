"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError } from "@/lib/api-error";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, canManageMembers, effectiveWorkspaceRole } from "@/lib/permissions";
import { useRoots } from "@/lib/hooks";
import { findOwningRoot } from "@/lib/roots";

/**
 * What the Share & publish dialog and its entry points know about the
 * signed-in user for one path: the looked-up workspace role (never Better
 * Auth's base role, `roleResolved`), whether they may write, whether they
 * manage the workspace, and the path's storage root.
 */
export function useLinkSession(path: string | null) {
  const appSession = useAppSession();
  const userId = appSession.data?.user?.id ?? null;
  const roleResolved = "roleResolved" in appSession && appSession.roleResolved === true;
  const role = effectiveWorkspaceRole(appSession);
  const { data: roots } = useRoots();
  const root = useMemo(() => findOwningRoot(roots ?? [], path), [roots, path]);
  return {
    userId,
    role,
    roleResolved,
    canEdit: canEditFiles(role),
    isManager: canManageMembers(role),
    root,
    /** Public links work on R2 and S3 storage only. */
    agentStorage: root?.provider === "agent",
  };
}

export interface RowNotice {
  tone: "error" | "info";
  text: string;
}

/**
 * A row command (Revoke, Unpublish) with an in-flight guard per row: a
 * second request for a row already running is ignored; the result is
 * reported only while the dialog that asked is still mounted. A 404 means
 * the row was already gone (or is no longer the user's to end): the shared
 * actions have dropped it, and this says so.
 */
export function useRowCommand(run: (id: string) => Promise<unknown>, failure: string) {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const inFlight = useRef(new Set<string>());
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set());
  const [notice, setNotice] = useState<RowNotice | null>(null);
  const runRef = useRef(run);
  runRef.current = run;

  const start = useCallback(async (id: string) => {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id);
    setPending(new Set(inFlight.current));
    setNotice(null);
    try {
      await runRef.current(id);
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof ApiError && error.status === 404) {
        setNotice({ tone: "info", text: "That link had already stopped working, or you can no longer end it. The list is refreshed." });
      } else {
        const reason = error instanceof Error && error.message ? ` ${error.message}` : "";
        setNotice({ tone: "error", text: `${failure}${reason}` });
      }
    } finally {
      inFlight.current.delete(id);
      if (mounted.current) setPending(new Set(inFlight.current));
    }
  }, [failure]);

  return { pending, start, notice, dismissNotice: useCallback(() => setNotice(null), []) };
}

/** Mounted flag for async steps that set local state after an await. */
export function useMountedRef() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
