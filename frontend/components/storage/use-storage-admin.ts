"use client";

import { Dispatch, FormEvent, SetStateAction, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HOME_PATH } from "@/lib/landing";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import type { StorageAgent, StorageRoot } from "@/lib/api";
import { useAgentActions, useRefreshWorkspaceRoots, useRootActions, useSetRootVersioning } from "@/lib/hooks";
import type { AgentTabUpdate } from "./agent-tab";

export type StorageProvider = "r2" | "s3" | "agent";

export type VersioningState = {
  supported: boolean;
  status: "Enabled" | "Suspended" | "Disabled";
  reason?: string;
};

export type CorsState =
  | { supported: false }
  | {
      supported: true;
      configured: boolean;
      matchesAppOrigin: boolean;
      expectedOrigin: string;
      configuredOrigins: string[];
      source?: "bucket" | "object";
      reason?: string;
    };

type ProbeState<T> = Record<string, T | "loading">;

async function probeRoots<T>(
  roots: StorageRoot[],
  probe: (root: StorageRoot) => Promise<T>,
  fallback: (root: StorageRoot) => T,
  setState: Dispatch<SetStateAction<ProbeState<T>>>,
): Promise<void> {
  const targets = roots.filter((root) => root.provider === "r2" || root.provider === "s3");
  setState((previous) => {
    const next = { ...previous };
    for (const root of targets) next[root.id] = "loading";
    return next;
  });
  await Promise.all(
    targets.map(async (root) => {
      let result: T;
      try {
        result = await probe(root);
      } catch {
        result = fallback(root);
      }
      setState((previous) => ({ ...previous, [root.id]: result }));
    }),
  );
}

/** ViewModel for /storage — owns the session gate, the bootstrap effect,
 *  all root/agent state, the versioning + CORS probes, and every
 *  mutation handler. View components receive slices of this bag as props. */
export function useStorageAdmin() {
  const router = useRouter();
  const { data: session, isPending } = useAppSession();
  const rootActions = useRootActions();
  const setRootVersioning = useSetRootVersioning();
  const agentActions = useAgentActions();
  // The shell's volumes (the sidebar's Files section, Explorer) follow every
  // change made here at once, not only on the next window focus.
  const refreshWorkspaceRoots = useRefreshWorkspaceRoots();

  const [roots, setRoots] = useState<StorageRoot[]>([]);
  const [canManage, setCanManage] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const [provider, setProvider] = useState<StorageProvider>("r2");
  const [name, setName] = useState("");
  const [bucket, setBucket] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [region, setRegion] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [prefix, setPrefix] = useState("");
  const [agents, setAgents] = useState<StorageAgent[]>([]);
  // Remove-storage modal state. Holds the root being confirmed for
  // removal, or `null` when closed. Replaces the old window.confirm so
  // the destructive side-effects can be laid out scannably.
  const [removeTarget, setRemoveTarget] = useState<StorageRoot | null>(null);
  // Versioning state, keyed by rootId. Populated lazily for R2/S3 roots;
  // agent-backed roots are omitted because their rows never render it.
  // "loading" while a probe is in-flight.
  const [versioning, setVersioning] = useState<
    ProbeState<VersioningState>
  >({});
  // CORS-probe state, keyed by rootId. Same shape as versioning above.
  // R2/S3 entries report whether the bucket's CORS rules include the
  // app's origin for GET (preview-pane prerequisite).
  const [cors, setCors] = useState<ProbeState<CorsState>>({});

  const sessionUserId = session?.user?.id;

  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
      return;
    }
    // Signed-out visitors never get here: the workspace shell sends them to
    // login first (docs/design/ui-refresh.md Appendix A, Session).
    if (isPending || !sessionUserId) return;

    let cancelled = false;
    Promise.all([
      rootActions.bootstrap(),
      agentActions.list().catch(() => [] as StorageAgent[]),
    ])
      .then(([rootsData, agentsData]) => {
        if (cancelled) return;
        setRoots(rootsData.roots);
        setCanManage(rootsData.canManage);
        setAgents(agentsData);
        setLoading(false);
        if (rootsData.canManage) {
          void loadVersioningFor(rootsData.roots);
          void loadCorsFor(rootsData.roots);
        }
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setError(err.message ?? "Failed to load storage roots");
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionUserId, isPending, router]);

  async function runStorageAction(
    actionKey: string,
    action: () => Promise<void>,
    fallbackMessage: string,
  ): Promise<void> {
    setBusy(actionKey);
    setError("");
    try {
      await action();
    } catch (err) {
      setError((err as Error).message ?? fallbackMessage);
    } finally {
      setBusy(null);
    }
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage) return;

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Display name is required.");
      return;
    }
    if (
      provider === "r2" &&
      (!bucket.trim() || !endpoint.trim() || !accessKeyId.trim() || !secretAccessKey)
    ) {
      setError("Bucket, endpoint, access key id, and secret are all required for R2.");
      return;
    }
    if (
      provider === "s3" &&
      (!bucket.trim() || !region.trim() || !accessKeyId.trim() || !secretAccessKey)
    ) {
      setError("Bucket, region, access key id, and secret are all required for S3.");
      return;
    }

    await runStorageAction("create", async () => {
      if (provider === "r2") {
        await rootActions.create({
          name: trimmedName,
          provider: "r2",
          bucket: bucket.trim(),
          endpoint: endpoint.trim(),
          accessKeyId: accessKeyId.trim(),
          secretAccessKey,
          prefix: prefix.trim() || undefined,
        });
      } else {
        // provider === "s3"
        await rootActions.create({
          name: trimmedName,
          provider: "s3",
          bucket: bucket.trim(),
          region: region.trim(),
          accessKeyId: accessKeyId.trim(),
          secretAccessKey,
          endpoint: endpoint.trim() || undefined,
          prefix: prefix.trim() || undefined,
        });
      }
      void refreshWorkspaceRoots();

      setName("");
      setBucket("");
      setEndpoint("");
      setRegion("");
      setAccessKeyId("");
      setSecretAccessKey("");
      setPrefix("");
      const fresh = await rootActions.list();
      setRoots(fresh);
      // Re-fetch versioning for the new root (and refresh the existing
      // ones — cheap, bounded by canManage). The newly-created R2/S3
      // root should show "Enabled" since the backend turns versioning on
      // at creation. The CORS probe shows "missing" until the admin
      // adds the policy in their provider dashboard.
      void loadVersioningFor(fresh);
      void loadCorsFor(fresh);
    }, "Failed to connect storage root");
  }

  function handleAgentTabChange(update: AgentTabUpdate): void {
    if (update.agents) setAgents(update.agents);
    if (update.roots) setRoots(update.roots);
    if (update.error !== undefined) setError(update.error);
  }

  /** Fires after the modal confirms a removal. The API call itself lives
   *  in the dialog so it can own the busy/error state — this handler
   *  just refreshes the row list. */
  async function refreshAfterRemove(): Promise<void> {
    // The removal went through, whether or not this list re-reads.
    void refreshWorkspaceRoots();
    try {
      setRoots(await rootActions.list());
    } catch (err) {
      setError((err as Error).message ?? "Failed to refresh storage list");
    }
  }

  /** Fan-out fetch of versioning status for every R2/S3 root. We could
   *  defer this until the user expands a row, but loading them all up-
   *  front keeps the toggle's initial state stable + lets the chip render
   *  on first paint. Agent roots are omitted because their rows hide it. */
  async function loadVersioningFor(rootsList: StorageRoot[]): Promise<void> {
    await probeRoots<VersioningState>(
      rootsList,
      (root) => rootActions.getVersioning(root.id),
      () => ({ supported: false, status: "Disabled" }),
      setVersioning,
    );
  }

  /** Fan-out fetch of CORS state for every R2/S3 root, mirroring the
   *  versioning probe. The chip tells the admin whether their bucket's
   *  CORS rules cover this app's origin for GET (preview-pane). */
  async function loadCorsFor(rootsList: StorageRoot[]): Promise<void> {
    await probeRoots<CorsState>(
      rootsList,
      async (root) => {
        const result = await rootActions.getCors(root.id);
        return result.supported
          ? {
              supported: true as const,
              configured: result.configured ?? false,
              matchesAppOrigin: result.matchesAppOrigin ?? false,
              expectedOrigin: result.expectedOrigin,
              configuredOrigins: result.configuredOrigins ?? [],
              source: result.source,
              reason: result.reason,
            }
          : { supported: false as const };
      },
      () => ({ supported: false }),
      setCors,
    );
  }

  /** Toggle versioning. Suspended is the "off" state — S3 has no real
   *  disable; existing versions are retained until a lifecycle rule
   *  expires them. */
  async function handleToggleVersioning(root: StorageRoot): Promise<void> {
    if (!canManage) return;
    const current = versioning[root.id];
    if (!current || current === "loading" || !current.supported) return;
    const next = current.status === "Enabled" ? false : true;
    await runStorageAction(`ver-${root.id}`, async () => {
      const res = await setRootVersioning(root.id, next);
      setVersioning((prev) => ({ ...prev, [root.id]: { supported: true, status: res.status } }));
    }, "Failed to update versioning");
  }

  return {
    loading,
    error,
    busy,
    canManage,
    roots,
    agents,
    versioning,
    cors,
    provider,
    setProvider,
    name,
    setName,
    bucket,
    setBucket,
    endpoint,
    setEndpoint,
    region,
    setRegion,
    accessKeyId,
    setAccessKeyId,
    secretAccessKey,
    setSecretAccessKey,
    prefix,
    setPrefix,
    removeTarget,
    setRemoveTarget,
    handleCreate,
    handleAgentTabChange,
    handleToggleVersioning,
    refreshAfterRemove,
  };
}
