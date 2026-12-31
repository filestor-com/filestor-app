import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { InfiniteQueryObserver, infiniteQueryOptions, useInfiniteQuery, useQueries, useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { isFileEditorRole, isManagerRole } from "@filestor/shared/permissions";
import { effectiveWorkspaceRole } from "./permissions";
import { api, type PublishedPage, type PublishProfileResponse, type ShareSummary, type StorageAgent, type StorageRoot } from "./api";
import { findOwningRoot } from "./roots";
import { relocationConflict } from "./relocation-error";
import { useExplorerStore } from "./store";
import { ApiError } from "./api-error";
import { useAppSession } from "./auth-client";
import { activeLinks, nextExpiryDelay, type ExpiringLink } from "./link-expiry";
import { nextApiTokenMetadataObservation } from "./api-token-observation";
import type { PasswordResetRecoveryRequest } from "@filestor/shared/password-reset-recovery";
import {
  copyIntoNoteAttachments,
  resolveAttachCopyWarnBytes,
  type AttachWire,
} from "./notes/attach";
import {
  insertExplorerFilesIntoNote,
  type AttachEditor,
} from "./notes/insert-attach";
import type { AttachFileRef } from "./notes/attach";
import { noteSaverScope } from "./notes/saver-registry";
import { IdentityChangedError, cacheWriteTicket, identityEpoch, identityTicket, isCurrentIdentityEpoch } from "./identity-epoch";
import { startWorkspaceWork, trackWorkspaceWork } from "./workspace-drain";
import { uploadFailure } from "./upload-failure";

/** Wire binding for the attach helpers in lib/notes/attach.ts — that module
 *  stays dependency-light (no `lib/api` import) so its unit tests don't
 *  need React; this is where the real backend surface gets attached. */
const ATTACH_WIRE: AttachWire = {
  files: api.files,
  auth: api.auth,
};

/** `actions` with every method refusing to run once the identity that
 *  captured `epoch` is gone (Appendix A, Identity). Shell pages remount for
 *  each identity, so a mount's actions belong to that identity: a workflow
 *  still running in a previous mount's closure gets `IdentityChangedError`
 *  at its next request instead of acting for the next user or workspace. */
function bindToIdentity<T extends object>(actions: T, epoch: number): T {
  const bound: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(actions)) {
    bound[name] = typeof value === "function"
      ? (...args: unknown[]) => (isCurrentIdentityEpoch(epoch)
        ? (value as (...a: unknown[]) => unknown)(...args)
        : Promise.reject(new IdentityChangedError()))
      : value;
  }
  return bound as T;
}

/** The attach wire for one workflow: every request checks that the identity
 *  that started it is still signed in, so a copy's later steps (create,
 *  list, download, upload) never run for the next identity (Appendix A,
 *  Identity). */
function identityBoundAttachWire(epoch: number): AttachWire {
  const bound = <A extends unknown[], R>(call: (...args: A) => Promise<R>) =>
    (...args: A): Promise<R> => (isCurrentIdentityEpoch(epoch) ? call(...args) : Promise.reject(new IdentityChangedError()));
  // Each method is looked up when called, as the plain wire would be.
  // Writes are tracked for a workspace switch's drain (lib/workspace-drain.ts)
  // but never refused: they are steps of an attachment workflow that started
  // before the switch. Its uploads can be cancelled from the switch.
  const files: AttachWire["files"] = {
    copy: bound((body) => trackWorkspaceWork("write", () => ATTACH_WIRE.files.copy(body))),
    list: bound((path) => ATTACH_WIRE.files.list(path)),
    content: bound((path, opts) => ATTACH_WIRE.files.content(path, opts)),
    upload: bound((dir, file, opts) => trackWorkspaceWork("upload", (signal) => api.files.upload(dir, file, { ...opts, signal }))),
    create: bound((body) => trackWorkspaceWork("write", () => ATTACH_WIRE.files.create(body))),
  };
  return { files, auth: { config: bound(() => ATTACH_WIRE.auth.config()) } };
}

/** Only projected metadata enters these caches. Session identity is included to
 * avoid reusing data across replacement sessions, and never contains a token. */
export function useApiTokenQueries(ownerId: string | null, sessionId: string | null, organizationId: string | null, enabled: boolean) {
  const client = useQueryClient();
  const identity = JSON.stringify([ownerId, sessionId]);
  const current = useRef({ identity, epoch: 0, mounted: true });
  if (current.current.identity !== identity) current.current = { identity, epoch: current.current.epoch + 1, mounted: true };
  const binding = current.current;
  const prefix = ["account-api-tokens", ownerId, sessionId] as const;
  const admitted = enabled && !!ownerId && !!sessionId;
  async function read<T>(operation: () => Promise<T>): Promise<T> {
    const epoch = binding.epoch;
    if (!admitted || !binding.mounted || current.current !== binding) throw new ApiError("API token information changed", null, 0);
    const result = await operation();
    if (!binding.mounted || current.current !== binding || binding.epoch !== epoch) throw new ApiError("API token information changed", null, 0);
    return result;
  }
  useEffect(() => {
    binding.mounted = true;
    return () => {
      binding.mounted = false;
      binding.epoch += 1;
      void client.cancelQueries({ queryKey: ["account-api-tokens", ownerId, sessionId] });
      client.removeQueries({ queryKey: ["account-api-tokens", ownerId, sessionId] });
    };
  }, [client, ownerId, sessionId, binding]);
  const metadata = useInfiniteQuery({
    queryKey: [...prefix, "list"], enabled: admitted, retry: false, refetchOnWindowFocus: true,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal }) => {
      const observation = nextApiTokenMetadataObservation();
      const page = await read(() => api.apiTokens.list(pageParam, signal));
      return { ...page, observation };
    },
    getNextPageParam: last => last.nextCursor ?? undefined,
  });
  const available = admitted && metadata.isSuccess && !metadata.error;
  const organizations = useQuery({ queryKey: [...prefix, "organizations"], enabled: available, retry: false, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => read(() => api.apiTokens.organizations(signal)) });
  const config = useQuery({ queryKey: [...prefix, "config"], enabled: available, retry: false,
    queryFn: ({ signal }) => read(() => api.apiTokens.config(signal)) });
  const accounts = useQuery({ queryKey: [...prefix, "accounts"], enabled: available, retry: false, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => read(() => api.apiTokens.accounts(signal)) });
  const context = useQuery({ queryKey: [...prefix, "context", organizationId], enabled: available && !!organizationId, retry: false, staleTime: 0, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => read(() => api.apiTokens.contextMode(organizationId!, signal)) });
  const role = useQuery({ queryKey: [...prefix, "role", organizationId], enabled: available && !!organizationId, retry: false, staleTime: 0, refetchOnWindowFocus: true,
    queryFn: ({ signal }) => read(() => api.apiTokens.role(organizationId!, signal)) });
  async function refresh() {
    // Infinite-query refetch starts with page one and derives each subsequent
    // cursor from its fresh predecessor. Retain rows while rereading all known
    // pages so a row's unknown action is not unmounted during recovery.
    await client.cancelQueries({ queryKey: [...prefix, "list"] });
    await client.invalidateQueries({ queryKey: prefix });
  }
  return { metadata, organizations, config, accounts, role, context, refresh };
}

/** Direct operations: no Query or Mutation cache receives proof, factors or mint output. */
export function useApiTokenActions() {
  return useMemo(() => ({
    start: api.apiTokens.start, progress: api.apiTokens.progress, review: api.apiTokens.review, cancel: api.apiTokens.cancel,
    create: api.apiTokens.create, rename: api.apiTokens.rename, revoke: api.apiTokens.revoke,
    password: api.apiTokens.password, google: api.apiTokens.google, totp: api.apiTokens.totp, backup: api.apiTokens.backup,
    accounts: api.apiTokens.accounts, methods: api.apiTokens.methods,
  }), []);
}

/** Browser approval workflows own sequencing; this exposes wire calls without caching proofs. */
export function useActionApprovalActions() {
  return useMemo(() => api.actionApprovals, []);
}

/** Whether a read failed because its entry is gone or no longer readable
 *  (a deleted folder, a revoked group grant): 404 or 403. */
export function isAccessLost(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 403 || error.status === 404);
}

/** Whether a read was refused because the workspace's billing has lapsed
 *  (402): the files are there, but unavailable until it is resolved. */
export function isBillingLapsed(error: unknown): boolean {
  return error instanceof ApiError && error.status === 402;
}

/** One retry, as the app's default, except for a lost entry (retrying a 403
 *  or 404 only delays its removal) or a lapsed workspace. */
function retryUnlessAccessLost(failures: number, error: unknown): boolean {
  return !isAccessLost(error) && !isBillingLapsed(error) && failures < 1;
}

/** The volumes the signed-in user can see in the active workspace. Under
 *  the `["roots"]` prefix, so every existing roots invalidation refreshes it
 *  too. Keyed by user and workspace; the role is not part of the key: the
 *  shell refreshes every shell query on a change of role
 *  (`refreshForRoleChange`, PR 12b), and resolving the role on load is not
 *  a change, so it never reads the volumes twice. */
export function workspaceRootsQueryKey(identity: { userId: string | null; organizationId: string | null }) {
  return ["roots", "identity", identity.userId, identity.organizationId] as const;
}

/** Whether a read says the caller may no longer see the workspace's files
 *  at all: signed out (401), removed or refused (403), gone (404), or the
 *  workspace's billing lapsed (402). */
export function isWorkspaceAccessEnded(error: unknown): boolean {
  return error instanceof ApiError && [401, 402, 403, 404].includes(error.status);
}

/**
 * The visible roots, keyed by the signed-in user and workspace, so one
 * identity's volumes never show for another (docs/design/ui-refresh.md
 * Appendix A, Identity; a role change refreshes them through the shell).
 * They are re-read on every window focus, so a root removed or a grant
 * revoked elsewhere leaves the sidebar without a reload; between focuses a
 * page that mounts reuses a recent answer rather than asking again.
 *
 * A read that ends access (401, 402, 403, 404 — removed from the workspace,
 * billing lapsed) is authoritative even after an earlier answer: React
 * Query keeps that answer as `data`, but no caller ever sees it again.
 */
export function useRoots() {
  const identity = useWorkspaceIdentity();
  const query = useQuery({
    queryKey: workspaceRootsQueryKey(identity),
    queryFn: () => api.roots.list(),
    enabled: identity.userId !== null,
    staleTime: 30_000,
    refetchOnWindowFocus: "always",
    retry: retryUnlessAccessLost,
  });
  useSessionCheckOnSignOut(query.error);
  if (query.data !== undefined && isWorkspaceAccessEnded(query.error)) return { ...query, data: undefined };
  return query;
}

function errorStatus(error: unknown): number | null {
  return error instanceof ApiError ? error.status : null;
}

/** Failed reads already acted on. Every observer of one query shares its
 *  error object (one per failed fetch), so a tree of folders acts once,
 *  not once per row. */
const handledSignOuts = new WeakSet<object>();
const handledWorkspaceEnds = new WeakSet<object>();

/**
 * A 401 from a shell read says the session ended: Better Auth is asked
 * again, so the workspace shell sends a signed-out visitor to login
 * (Appendix A, Session). Once per failed read.
 */
function useSessionCheckOnSignOut(error: unknown) {
  const session = useAppSession();
  const refetchSession = useRef<(() => unknown) | undefined>(undefined);
  refetchSession.current = "refetch" in session && typeof session.refetch === "function" ? session.refetch : undefined;
  useEffect(() => {
    if (errorStatus(error) !== 401 || handledSignOuts.has(error as object)) return;
    handledSignOuts.add(error as object);
    void refetchSession.current?.();
  }, [error]);
}

/** Re-reads every shell consumer's volumes (`["roots"]`) after a change to
 *  them, such as Settings → Storage's create, attach or remove. */
export function useRefreshWorkspaceRoots() {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.invalidateQueries({ queryKey: ["roots"] }), [queryClient]);
}

/**
 * Drops cached folder listings a lost entry leaves behind (Appendix A,
 * Identity): every listing under `path` (not `path`'s own, which its
 * observer still shows as the error), or, with `outside`, every listing of
 * a root that is no longer visible — by root id, so a root deleted and
 * recreated at the same path takes its old listings with it. Nothing then
 * repaints a revoked folder's or a departed root's contents.
 */
export function useForgetFolderListings() {
  const queryClient = useQueryClient();
  return useMemo(() => ({
    under: (path: string) => {
      const prefix = path.endsWith("/") ? path : `${path}/`;
      queryClient.removeQueries({
        queryKey: ["files"],
        predicate: (query) => typeof query.queryKey[1] === "string" && (query.queryKey[1] as string).startsWith(prefix),
      });
    },
    /** The lost folder's own listings, once nothing shows them any more (a
     *  shown one would only be read again at once); until then every reader
     *  masks them (`useFiles`). */
    lostFolder: (path: string) => {
      queryClient.removeQueries({ queryKey: ["files", path], type: "inactive" });
    },
    outside: (visibleRootIds: ReadonlySet<string>) => {
      queryClient.removeQueries({
        queryKey: ["files"],
        predicate: (query) => !visibleRootIds.has(query.queryKey[4] as string),
      });
    },
  }), [queryClient]);
}

/** Who a shell query's data belongs to. Part of every key below, so one
 *  identity's data never paints for another (Appendix A, Identity). The
 *  same as Home's (PR 15), so both share one agent-status query. */
export type WorkspaceIdentity = SearchIdentity;

/**
 * The signed-in user, active workspace and workspace role. The role is the
 * effective workspace role (`effectiveWorkspaceRole`: the looked-up role
 * once resolved, else null): Better Auth's base account role can read
 * `admin` without being a workspace admin, so nothing role-gated is
 * requested or offered from it.
 */
export function useWorkspaceIdentity(): WorkspaceIdentity {
  const session = useAppSession();
  const userId = session.data?.user?.id ?? null;
  const organizationId = session.data?.session?.activeOrganizationId ?? null;
  const role = effectiveWorkspaceRole(session);
  return useMemo(() => ({ userId, organizationId, role }), [userId, organizationId, role]);
}

/**
 * One agent's status from the shared status query, for every consumer: null
 * until the first answer; `unknown` whenever the latest read failed — even
 * with an earlier answer cached, which is stale then and never shown as
 * live; otherwise Online, or Offline for an agent missing from the list.
 */
export function agentStateFor(
  query: { data: readonly AgentStatus[] | undefined; isError: boolean },
  agentId: string | null,
): "online" | "offline" | "unknown" | null {
  if (query.isError) return "unknown";
  if (!query.data) return null;
  return query.data.find((agent) => agent.id === agentId)?.online ? "online" : "offline";
}

/** Agent status refresh while a page that shows it is mounted (§ 4.2). */
export const AGENT_STATUS_REFRESH_MS = 30_000;

export interface AgentStatus {
  readonly id: string;
  readonly online: boolean;
}

export function agentStatusQueryKey(identity: WorkspaceIdentity) {
  return ["shell", "agents", identity.userId, identity.organizationId, identity.role] as const;
}

// Only the status leaves the query: agents' names, versions and tunnel
// hostnames are not needed where status is shown.
const projectAgentStatuses = (agents: StorageAgent[]): AgentStatus[] =>
  agents.map((agent) => ({ id: agent.id, online: agent.online }));

/**
 * Online/Offline for storage agents, refreshed every 30 seconds and on
 * window focus while mounted (§ 4.2) — never while the page is hidden
 * (React Query pauses the interval) and never two reads at once (a refetch
 * joins the one in flight). Callers enable it only when a visible volume is
 * agent-backed and show status only for those volumes (Appendix A, Data
 * visibility). The sidebar's Files section and Home share this one query.
 */
export function useAgentStatuses(identity: WorkspaceIdentity, enabled: boolean) {
  return useQuery({
    queryKey: agentStatusQueryKey(identity),
    queryFn: () => api.agents.list(),
    select: projectAgentStatuses,
    enabled: enabled && identity.userId !== null,
    retry: false,
    refetchInterval: AGENT_STATUS_REFRESH_MS,
    refetchOnWindowFocus: true,
  });
}

/** Credentialed URL → object-URL for embedding (the PDF preview frames a
 *  `blob:` URL because the content endpoint sends X-Frame-Options: DENY).
 *  Lives in the ViewModel layer so Views never call fetch() directly. */
export function useBlobUrl(url: string | null) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    fetch(url, { credentials: "include" })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.blob();
      })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setBlobUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);
  return { blobUrl, failed };
}

/** The cache key of a folder listing: under `["files", path]`, so every
 *  existing invalidation (all listings, or one folder's) still reaches it;
 *  keyed by the root the folder is listed under, so a root deleted and
 *  recreated at the same path never reads the old one's entries; and by
 *  the signed-in identity, so one user's or workspace's folders never show
 *  for another (Appendix A, Identity). */
export function folderListingQueryKey(path: string | null, rootId: string | null, sort: string, order: string, identity: WorkspaceIdentity) {
  return ["files", path, sort, order, rootId, identity.userId, identity.organizationId] as const;
}

/** Explorer's paged folder listing, shared by `useFiles` and `useListingReveal`
 *  so both read and extend the same cached pages. The request takes the
 *  query's signal, so a page whose query is cancelled (its last observer
 *  left mid-fetch) is aborted and never written. */
function folderListingOptions(path: string | null, rootId: string | null, sort: string, order: string, identity: WorkspaceIdentity) {
  return infiniteQueryOptions({
    queryKey: folderListingQueryKey(path, rootId, sort, order, identity),
    queryFn: ({ pageParam, signal }) => api.files.listPage(path!, sort, order, pageParam, undefined, { signal }),
    staleTime: 5000,
    // A folder deleted or a grant revoked elsewhere shows on return to the
    // window, without a reload (Appendix A, Identity).
    refetchOnWindowFocus: true,
    retry: retryUnlessAccessLost,
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
  });
}

/**
 * The root whose contents the server serves for `path`: the listing API
 * takes a path, not a root, and the backend resolves overlapping roots to
 * the most specific (`findOwningRoot` follows the same rule). The cache is
 * keyed by that root, so a folder reached through a less specific root's
 * branch is cached as what it is; `fallback` (the root it was reached
 * through) serves only until the roots are known.
 */
function servingRootId(roots: readonly StorageRoot[] | undefined, path: string | null, fallback: string | null): string | null {
  return (roots && path ? findOwningRoot(roots, path)?.id : undefined) ?? fallback;
}

/** A folder's listing, keyed by the root the server serves it from. */
export function useFiles(path: string | null, rootId: string | null, sort = "name", order = "asc") {
  const identity = useWorkspaceIdentity();
  const { data: roots } = useRoots();
  const query = useInfiniteQuery({
    ...folderListingOptions(path, servingRootId(roots, path, rootId), sort, order, identity),
    enabled: !!path && identity.userId !== null,
  });
  // A read that says the folder is gone or no longer readable (or that
  // access to the workspace ended) wins over entries kept from before it:
  // no reader ever shows them again (Appendix A, Identity).
  const ended = isWorkspaceAccessEnded(query.error);
  // A 401 or 402 here is about the workspace, not this folder: the roots
  // read is asked again and decides for every shell surface (the sidebar's
  // notice, Explorer's), and a 401 re-checks the session.
  const queryClient = useQueryClient();
  const { userId, organizationId } = identity;
  const { error } = query;
  useEffect(() => {
    const status = errorStatus(error);
    if ((status !== 401 && status !== 402) || handledWorkspaceEnds.has(error as object)) return;
    handledWorkspaceEnds.add(error as object);
    void queryClient.invalidateQueries({ queryKey: workspaceRootsQueryKey({ userId, organizationId }) }, { cancelRefetch: false });
  }, [error, queryClient, userId, organizationId]);
  useSessionCheckOnSignOut(error);
  const files = useMemo(
    () => (ended ? undefined : query.data?.pages.flatMap((page) => page.entries)),
    [query.data, ended],
  );
  return {
    ...query,
    data: files,
  };
}

/** Folders larger than this many pages (200 entries each) are not paged
 *  through to reveal one entry. */
export const LISTING_REVEAL_MAX_PAGES = 50;

export type ListingRevealOutcome = "found" | "missing" | "beyond-limit" | "cancelled";

/**
 * Makes Explorer's listing of `folder` (under the given sort) hold `path`,
 * by refreshing that same infinite query, then asking for the next page as "Load more"
 * does, until the entry is listed, the folder ends, the page limit is
 * reached or `signal` aborts.
 *
 * Pages are only ever fetched and stored by React Query's infinite-query
 * behavior, which takes the next cursor from the pages cached at that
 * moment and refetches all pages in order on an invalidation, so a refetch
 * during the reveal can't leave a page fetched with a superseded cursor.
 * The reveal watches the query through its own observer: an abort stops
 * the loop and drops the observer, and when it was the query's last one
 * React Query cancels the page in flight (its request takes the query's
 * signal) and reverts, so nothing more is requested or written.
 */
export function useListingReveal() {
  const queryClient = useQueryClient();
  const identity = useWorkspaceIdentity();
  const { data: roots } = useRoots();
  return useCallback(async ({ folder, rootId, path, sort, order, signal }: {
    folder: string;
    rootId: string;
    path: string;
    sort: string;
    order: string;
    signal: AbortSignal;
  }): Promise<ListingRevealOutcome> => {
    if (signal.aborted) return "cancelled";
    const options = folderListingOptions(folder, servingRootId(roots, folder, rootId), sort, order, identity);
    const ticket = cacheWriteTicket();
    const cancelled = () => signal.aborted || !ticket.current();
    const previous = queryClient.getQueryState(options.queryKey);
    const observer = new InfiniteQueryObserver(queryClient, { ...options, refetchOnMount: false });
    const subscription = observer.subscribe(() => undefined);
    let subscribed = true;
    const unsubscribe = () => {
      if (!subscribed) return;
      subscribed = false;
      subscription();
    };
    signal.addEventListener("abort", unsubscribe, { once: true });
    const listed = (data: { pages: Array<{ entries: Array<{ path: string }> }> } | undefined) =>
      !!data?.pages.some((page) => page.entries.some((entry) => entry.path === path));
    try {
      // A cached page can outlive a file or a grant. Even an in-flight
      // request started before this selection can still return the old
      // contents. Join that request first without cancelling another reader.
      if (previous && previous.fetchStatus !== "idle") {
        await observer.refetch({ cancelRefetch: false });
        if (cancelled()) return "cancelled";
      }
      // React Query refreshes every loaded page with fresh cursors. Keep
      // the reveal bound even if Explorer loaded more pages manually.
      const baseline = queryClient.getQueryState(options.queryKey);
      if ((baseline?.data?.pages.length ?? 0) > LISTING_REVEAL_MAX_PAGES) return "beyond-limit";
      let previousUpdate = baseline?.dataUpdateCount;
      await observer.refetch({ cancelRefetch: false });
      for (let step = 0; step < LISTING_REVEAL_MAX_PAGES * 2; step += 1) {
        if (cancelled()) return "cancelled";
        const result = observer.getCurrentResult();
        if (result.isFetching) {
          await observer.refetch({ cancelRefetch: false });
          continue;
        }
        if (result.isError) throw result.error;
        // Cancelling a refresh can restore a successful earlier result.
        const update = queryClient.getQueryState(options.queryKey)?.dataUpdateCount;
        if (update === undefined || update === previousUpdate) return "cancelled";
        previousUpdate = update;
        if (listed(result.data)) return "found";
        if (result.data && !result.hasNextPage) return "missing";
        if ((result.data?.pages.length ?? 0) >= LISTING_REVEAL_MAX_PAGES) return "beyond-limit";
        // Without cancelRefetch, a refetch already in flight is awaited
        // rather than raced, and the loop re-checks its coherent result.
        await observer.fetchNextPage({ cancelRefetch: false });
      }
      return cancelled() ? "cancelled" : "beyond-limit";
    } catch (error) {
      if (cancelled()) return "cancelled";
      throw error;
    } finally {
      signal.removeEventListener("abort", unsubscribe);
      unsubscribe();
    }
  }, [queryClient, identity, roots]);
}

export function useFilePreview(path: string | null) {
  return useQuery({
    queryKey: ["preview", path],
    queryFn: () => api.files.preview(path!),
    enabled: !!path,
  });
}

/** Who is searching. Part of every palette search key (docs/design/ui-refresh.md
 *  Appendix A, Identity), so one identity's results never paint for another. */
export interface SearchIdentity {
  userId: string | null;
  organizationId: string | null;
  role: string | null;
}

/** A volume and optionally a folder in it; nulls search everywhere the
 *  caller can read. The server filters by both and by ACL scope. */
export interface SearchScope {
  rootId: string | null;
  path: string | null;
}

export function searchPaletteQueryKey(identity: SearchIdentity, scope: SearchScope, term: string) {
  return ["search", "palette", identity.userId, identity.organizationId, identity.role, scope.rootId, scope.path, term] as const;
}

/**
 * The search palette's query. Each term is its own query, so a slow earlier
 * response can never overwrite a newer one; the request's signal aborts it
 * when the term or scope moves on or the palette unmounts. While the next
 * term loads, the previous results stay as placeholder data, but only for
 * the same identity and scope. Nothing is cached once a term is left or the
 * palette closes (`gcTime: 0`), so the next opening never shows rows a file
 * mutation has since renamed, moved or deleted.
 */
export function useSearchPaletteResults({ term, scope, identity, enabled }: {
  term: string;
  scope: SearchScope;
  identity: SearchIdentity;
  enabled: boolean;
}) {
  const queryKey = searchPaletteQueryKey(identity, scope, term);
  return useQuery({
    queryKey,
    queryFn: ({ signal }) => api.search.query(term, scope.rootId ?? undefined, scope.path ?? undefined, { signal }),
    enabled: enabled && term.length > 0,
    retry: false,
    staleTime: 0,
    gcTime: 0,
    placeholderData: (previous, previousQuery) =>
      previousQuery && previousQuery.queryKey.slice(0, -1).every((part, index) => part === queryKey[index])
        ? previous
        : undefined,
  });
}

/** J/5 reset completion with the explicit API-token revoke-all choice. No
 *  cache is touched: the caller is signed out, and the reset mints nothing. */
export function usePasswordResetRecovery() {
  return useMutation({
    mutationFn: (body: PasswordResetRecoveryRequest) => api.passwordReset.recover(body),
  });
}

// The write hooks below start tracked work (lib/workspace-drain.ts): a
// workspace switch waits for it, and refuses to start any while it drains,
// so a loop over entries (Move to / Copy to, an upload dialog's files)
// stops between them (docs/design/ui-refresh.md § 4.2, Workspace switcher).

export function useCreateEntry() {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: (body: { parentPath: string; name: string; type: "file" | "directory" }) => {
      if (!identity.current()) throw new IdentityChangedError();
      return startWorkspaceWork("write", () => api.files.create(body));
    },
    onSuccess: () => {
      if (identity.current()) return queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

// Explorer alone opts in. Notes makes its own explicit replacement choices.
function moveInExplorer(sourcePath: string, targetDir: string) {
  return api.files.move({ sourcePath, targetDir, exclusive: true });
}

function useExplorerRelocation<T extends { path: string } | { sourcePath: string }>(
  run: (body: T) => ReturnType<typeof api.files.move>,
  activeMove?: () => string[] | null,
) {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: (body: T) => {
      if (!identity.current()) throw new IdentityChangedError();
      return startWorkspaceWork("write", () => run(body));
    },
    onSuccess: (entry, body) => {
      if (!identity.current()) return;
      const source = "path" in body ? body.path : body.sourcePath;
      if (entry.path !== source) {
        useExplorerStore.getState().removeRelocated([source], activeMove?.());
      }
    },
    // A failed folder copy can leave some children at the destination.
    onSettled: () => {
      if (identity.current()) return queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export function useRenameEntry() {
  return useExplorerRelocation((body: { path: string; newName: string }) =>
    api.files.rename(body.path.startsWith("agent://") ? body : { ...body, exclusive: true }));
}

export function useMoveEntry(activeMove?: () => string[] | null) {
  return useExplorerRelocation(
    ({ sourcePath, targetDir }: { sourcePath: string; targetDir: string }) => moveInExplorer(sourcePath, targetDir),
    activeMove,
  );
}

export function useCopyEntry() {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: (body: { sourcePath: string; targetDir: string }) => {
      if (!identity.current()) throw new IdentityChangedError();
      return startWorkspaceWork("write", () => api.files.copy(body));
    },
    // Copy can stop after writing only part of a folder.
    onSettled: () => {
      if (identity.current()) void queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

// Both the picker and external drops are create-only. A listing preflight
// would miss concurrent writers and entries outside the loaded page.
function uploadNewFile(targetDir: string, file: File, batch?: AbortSignal) {
  return startWorkspaceWork("upload", (workspace) => {
    const signal = batch ? AbortSignal.any([batch, workspace]) : workspace;
    signal.throwIfAborted();
    return api.files.upload(targetDir, file, { exclusive: true, signal });
  });
}

export function useUploadFile() {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    // Never queue a write for reconnect after the picker has gone away.
    networkMode: "always",
    retry: false,
    mutationFn: ({ targetDir, file, signal }: { targetDir: string; file: File; signal?: AbortSignal }) => {
      if (!identity.current()) throw new IdentityChangedError();
      return uploadNewFile(targetDir, file, signal);
    },
    onSettled: () => {
      // A disconnected listing must not stall the picker's failure report.
      if (identity.current()) void queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

export type TransferFailure = { path: string; error: string; conflict?: boolean };

/** Run a copy/move batch and refresh listings exactly once. */
export function useTransferEntries() {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      operation,
      paths,
      targetDir,
    }: {
      operation: "copy" | "cut";
      paths: string[];
      targetDir: string;
    }): Promise<{ succeeded: string[]; failures: TransferFailure[] }> => {
      if (!identity.current()) return { succeeded: [], failures: [] };
      // A workspace switch can refuse the whole batch before it starts.
      const settled = await startWorkspaceWork("write", () => Promise.allSettled(
        paths.map((sourcePath) => operation === "copy"
          ? api.files.copy({ sourcePath, targetDir })
          : moveInExplorer(sourcePath, targetDir)),
      )).catch((reason) => paths.map(() => ({ status: "rejected" as const, reason })));
      const succeeded: string[] = [];
      const moved: string[] = [];
      const failures: TransferFailure[] = [];
      settled.forEach((result, index) => {
        const path = paths[index];
        if (result.status === "fulfilled") {
          succeeded.push(path);
          if (operation === "cut" && result.value.path !== path) moved.push(path);
          return;
        }
        const conflict = operation === "cut" && relocationConflict(result.reason, "move");
        if (conflict) failures.push({ path, error: conflict, conflict: true });
        else failures.push({ path, error: result.reason instanceof Error ? result.reason.message : "Transfer failed" });
      });
      if (moved.length && identity.current()) useExplorerStore.getState().removeRelocated(moved);
      return { succeeded, failures };
    },
    onSettled: () => {
      if (identity.current()) return queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

/** Upload a browser File batch with one listing refresh and per-file errors. */
export function useUploadFiles() {
  const queryClient = useQueryClient();
  const [identity] = useState(identityTicket);
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({ targetDir, files }: { targetDir: string; files: File[] }) => {
      if (!identity.current()) return [];
      // A workspace drain refuses each start. Report it through the same
      // per-file channel as cancellation rather than rejecting the drop.
      const settled = await Promise.allSettled(files.map((file) => uploadNewFile(targetDir, file)));
      return settled.flatMap((result, index) => result.status === "rejected"
        ? [uploadFailure(files[index], result.reason)]
        : []);
    },
    onSettled: () => {
      if (identity.current()) return queryClient.invalidateQueries({ queryKey: ["files"] });
    },
  });
}

// --- Notes workspace ---

/** Single source for the notes-graph cache key — `useNotesGraph` reads it
 *  and `useNotesActions().refreshGraph` reseeds it; if the two drifted, the
 *  graph would silently stop updating after edits. */
export function notesGraphQueryKey(rootId: string | null) {
  return ["notes-graph", rootId] as const;
}

/** A vault's index. A 403 or 404 (the vault gone or no longer readable) or
 *  a 402 is never retried: it answers at once, so the sidebar hides an
 *  index read before it without waiting out a retry. */
export function useNotesGraph(rootId: string | null) {
  return useQuery({
    queryKey: notesGraphQueryKey(rootId),
    queryFn: () => api.notes.graph(rootId!),
    enabled: !!rootId,
    staleTime: 30_000,
    retry: retryUnlessAccessLost,
  });
}

/** Shared options for the `["note-content", path]` cache — used by
 *  `useNoteContent`, `useNotesActions().noteText`, and calendar-view's
 *  `useQueries` fan-out so all three share one fetch + one entry. */
export function noteContentQueryOptions(path: string) {
  return {
    queryKey: ["note-content", path] as const,
    queryFn: () => api.files.content(path, { inline: true }).then((r) => r.text()),
    // Editor is the source of truth once loaded; don't refetch underneath it.
    staleTime: Infinity,
    gcTime: 5 * 60_000,
  };
}

/**
 * A note found deleted or no longer readable (403/404) while open in a tab
 * (docs/design/ui-refresh.md Appendix A, Identity): its cached content goes,
 * it leaves its vault's cached graph at once — the tree and every backlink
 * computed from it — and the graph is read again. Only for a note whose
 * editor no longer owns the content (no unsaved edits).
 */
export function useForgetLostNote() {
  const queryClient = useQueryClient();
  return useCallback((path: string, rootId: string) => {
    queryClient.removeQueries({ queryKey: ["note-content", path], exact: true });
    const key = notesGraphQueryKey(rootId);
    queryClient.setQueryData<Awaited<ReturnType<typeof api.notes.graph>>>(key, (graph) =>
      graph ? { ...graph, notes: graph.notes.filter((note) => note.path !== path) } : graph);
    void queryClient.invalidateQueries({ queryKey: key });
  }, [queryClient]);
}

/** Raw markdown text of a note. `inline=1` streams bytes so a credentialed
 *  fetch can read them; we decode to a string for the editor. */
export function useNoteContent(path: string | null) {
  return useQuery({
    ...noteContentQueryOptions(path!),
    enabled: !!path,
  });
}

/**
 * A note's content as the cache holds it — what its editor loaded or last
 * saved — without ever requesting it (the note side panel's Outline,
 * docs/design/ui-refresh.md § 5.3). A note whose content was dropped (its
 * access lost, `useForgetLostNote`) reads as undefined and is never read
 * again from here.
 */
export function useCachedNoteContent(path: string | null): string | undefined {
  // Subscribed to the cache itself rather than through a (disabled) query
  // observer: an observer keeps a removed query's data until something else
  // re-renders it, and adds options of its own to the shared query.
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe((event) => {
      const [kind, key] = event.query.queryKey;
      if (kind === "note-content" && key === path) onChange();
    }),
    [queryClient, path],
  );
  const read = useCallback(
    () => (path ? queryClient.getQueryData<string>(["note-content", path]) : undefined),
    [queryClient, path],
  );
  return useSyncExternalStore(subscribe, read, read);
}

// --- Imperative wire actions (ViewModels for event/effect-driven callers) ---

/** `call` as one tracked write for a workspace switch's drain: never refused,
 *  because these are the steps of workflows that may have started before the
 *  switch (create, then write), but waited for. */
function trackedWrite<A extends unknown[], R>(call: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return (...args: A) => trackWorkspaceWork("write", () => call(...args));
}

/** Bound `api.files` actions for components that manage their own
 *  loading/error state and refresh semantics. Returns a stable object —
 *  callers get the wire surface without importing `lib/api` themselves.
 *  Writes are tracked for a workspace switch (lib/workspace-drain.ts);
 *  uploads can be cancelled from it. */
export function useFileActions() {
  return useMemo(() => bindToIdentity({
    info: api.files.info,
    list: api.files.list,
    content: api.files.content,
    previewPdf: api.files.previewPdf,
    create: trackedWrite(api.files.create),
    rename: trackedWrite(api.files.rename),
    move: trackedWrite(api.files.move),
    // The drain acts on this identity's saver scope, and the request is sent
    // only if the identity is still signed in once it has drained.
    deleteEntry: trackedWrite(async (body: Parameters<typeof api.files.delete>[0]) => {
      const ticket = identityTicket();
      const release = await noteSaverScope().pauseForDeletion([body.path]);
      let deleted: string[] = [];
      try {
        if (!ticket.current()) throw new IdentityChangedError();
        const result = await api.files.delete(body);
        deleted = [body.path];
        return result;
      } finally {
        release(deleted);
      }
    }),
    bulkDelete: trackedWrite(async (paths: string[]) => {
      const ticket = identityTicket();
      const release = await noteSaverScope().pauseForDeletion(paths);
      let deleted: string[] = [];
      try {
        if (!ticket.current()) throw new IdentityChangedError();
        const result = await api.files.bulkDelete(paths);
        deleted = result.results.filter((entry) => entry.ok).map((entry) => entry.path);
        return result;
      } finally {
        release(deleted);
      }
    }),
    upload: (targetDir: string, file: File, opts?: { exclusive?: boolean }) =>
      trackWorkspaceWork("upload", (signal) => api.files.upload(targetDir, file, { ...opts, signal })),
    updateText: trackedWrite(api.files.updateText),
    versions: api.files.versions,
    restore: trackedWrite(api.files.restore),
    undelete: trackedWrite(api.files.undelete),
  }, identityEpoch()), []);
}

// --- Public links: share links and published pages --------------------------
// docs/design/ui-refresh.md § 4.2 (Published), § 5.2 (Shared column), § 5.6.
//
// Every key is `[root, userId, organizationId, role, ...]` (Appendix A,
// Identity): a change of signed-in user, workspace or role reads a different
// entry — never the previous identity's rows — and the previous identity's
// entries are cancelled and dropped. Nothing is requested until the live
// workspace role has replaced Better Auth's base role in the session.

const PUBLISHED_PAGES_KEY = "published-pages";
const SHARE_LINKS_KEY = "share-links";

/** `mine`: links the user created. `organization`: every link in the
 *  workspace, for owners and admins only. */
export type ShareLinkScope = "mine" | "organization";

/** `idle`: nothing will be requested (no session or workspace, disabled, or
 *  not allowed). `loading` includes waiting for the workspace role. */
export type PublicLinkQueryStatus = "idle" | "loading" | "error" | "ready";

type PublishListing = Awaited<ReturnType<typeof api.publish.listMine>>;
type ShareListing = Awaited<ReturnType<typeof api.shares.listMine>>;
type QueryClientHandle = ReturnType<typeof useQueryClient>;

interface LinkCacheIdentity {
  userId: string;
  organizationId: string;
  role: string;
}

/** `signed-out` and `no-workspace` request nothing and keep nothing;
 *  `resolving` waits for the live workspace role and keeps the cache. */
type LinkIdentityState = "signed-out" | "no-workspace" | "resolving" | "ready";

function useLinkCacheIdentity(): { identity: LinkCacheIdentity | null; state: LinkIdentityState } {
  const session = useAppSession();
  const { data, isPending } = session;
  const userId = data?.user?.id ?? null;
  const organizationId = data?.session?.activeOrganizationId ?? null;
  // Only the looked-up workspace role counts: after a failed lookup the
  // session carries Better Auth's base role, and its `admin` is not a
  // workspace admin (docs/design/role-resolved-least-privilege.md).
  const role = effectiveWorkspaceRole(session);
  const identity = useMemo(
    () => (userId && organizationId && role ? { userId, organizationId, role } : null),
    [userId, organizationId, role],
  );
  const state: LinkIdentityState = identity
    ? "ready"
    : !userId
      ? isPending ? "resolving" : "signed-out"
      : !organizationId ? "no-workspace" : "resolving";
  return { identity, state };
}

/** The identity part of a key: `[userId, organizationId, role]`, or nulls. */
const identityKey = (identity: LinkCacheIdentity | null) =>
  [identity?.userId ?? null, identity?.organizationId ?? null, identity?.role ?? null] as const;

/** Drop `root` entries that belong to anyone but the current identity — on
 *  a change of user, workspace or role, on leaving the workspace and on
 *  sign-out — but not while the role is still resolving. Idempotent, so
 *  every consumer runs it. */
function useDropOtherIdentities(root: string, identity: LinkCacheIdentity | null, state: LinkIdentityState) {
  const client = useQueryClient();
  const [userId, organizationId, role] = identityKey(identity);
  useEffect(() => {
    if (state === "resolving") return;
    const filters = {
      predicate: (query: { queryKey: readonly unknown[] }) =>
        query.queryKey[0] === root &&
        (query.queryKey[1] !== userId || query.queryKey[2] !== organizationId || query.queryKey[3] !== role),
    };
    void client.cancelQueries(filters);
    client.removeQueries(filters);
  }, [client, root, userId, organizationId, role, state]);
}

/**
 * A render tick that advances when the next live link in `links` expires
 * (and on window focus or when the tab becomes visible), so a list filtered
 * with `activeLinks(…, Date.now())` drops the link as it expires. Waits
 * longer than `setTimeout` allows wake at the bound and reschedule
 * (Appendix A, Timers).
 */
export function useLinkExpiryClock(links: readonly ExpiringLink[] | undefined): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!links?.length) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      const delay = nextExpiryDelay(links, Date.now());
      if (delay !== null) timer = setTimeout(wake, delay);
    };
    const wake = () => {
      if (!live) return;
      setTick((value) => value + 1);
      schedule();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") wake();
    };
    schedule();
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [links]);
  return tick;
}

function queryStatus(
  query: { isError: boolean; data: unknown },
  wanted: boolean,
  identity: LinkIdentityState,
  active: boolean,
): PublicLinkQueryStatus {
  if (!wanted) return "idle";
  if (identity === "resolving") return "loading";
  if (!active) return "idle";
  if (query.data !== undefined) return "ready";
  if (query.isError) return "error";
  return "loading";
}

export interface LivePublishedPages {
  status: PublicLinkQueryStatus;
  /** The user's live pages in this workspace (not revoked; no expiry or one
   *  in the future), newest first. Re-filtered as each one expires. */
  pages: PublishedPage[];
  /** Handle, custom domain and template from the same response. */
  profile: PublishProfileResponse | null;
  /** The last failed read. With `status: "ready"` it is a failed refresh
   *  and `pages` still holds the previous result. */
  error: Error | null;
  refetch: () => void;
}

/**
 * The one shared "live published pages" query (§ 4.2 Published): the
 * sidebar, the note properties row, the Share & publish dialog and
 * Settings → Publishing read it. Keyed by user, organization and role and
 * dropped when any of them changes; publishing (the new page shows at once),
 * unpublishing and handle/domain changes made through `usePublishActions`
 * (or a revoke through `useShareActions`) refresh it, and a page leaves the
 * list as it expires. `GET /api/publish` is billing-gated, so lists that must
 * stay usable while a workspace is lapsed (Notes and Files) use
 * `useActiveShareLinks` instead.
 */
export function useLivePublishedPages({ enabled = true }: { enabled?: boolean } = {}): LivePublishedPages {
  const { identity, state } = useLinkCacheIdentity();
  useDropOtherIdentities(PUBLISHED_PAGES_KEY, identity, state);
  const active = enabled && identity !== null;
  const query = useQuery({
    queryKey: [PUBLISHED_PAGES_KEY, ...identityKey(identity)],
    queryFn: ({ signal }) => api.publish.listMine(signal),
    enabled: active,
    refetchOnWindowFocus: true,
  });
  const tick = useLinkExpiryClock(query.data?.pages);
  const pages = useMemo(
    () => (query.data ? activeLinks(query.data.pages, Date.now()) : []),
    // `tick` re-filters at the next expiry.
    [query.data, tick],
  );
  const profile = useMemo(() => {
    if (!query.data) return null;
    const { pages: _pages, ...rest } = query.data;
    return rest;
  }, [query.data]);
  const { refetch } = query;
  return {
    status: queryStatus(query, enabled, state, active),
    pages: active ? pages : [],
    profile: active ? profile : null,
    error: active ? query.error : null,
    refetch: useCallback(() => void refetch(), [refetch]),
  };
}

export interface ActiveShareLinks {
  status: PublicLinkQueryStatus;
  /** Active links (not revoked, not expired) of both kinds, newest first —
   *  callers that show only share links filter on `kind === "download"`.
   *  Re-filtered as each one expires. */
  links: ShareSummary[];
  error: Error | null;
  refetch: () => void;
}

/**
 * Active links from `GET /api/shares`, the user's own (`mine`, any role) or
 * the workspace's (`organization`, owners and admins; never requested for
 * anyone else). `null` requests nothing. Keyed by user, organization and
 * role and dropped when any of them changes; creating or revoking through
 * `useShareActions`, and publishing or unpublishing through
 * `usePublishActions`, refresh it. Billing-exempt, so it answers while the
 * workspace is lapsed.
 */
export function useActiveShareLinks(scope: ShareLinkScope | null): ActiveShareLinks {
  const { identity, state } = useLinkCacheIdentity();
  useDropOtherIdentities(SHARE_LINKS_KEY, identity, state);
  const allowed = scope === "mine" || (scope === "organization" && isManagerRole(identity?.role));
  const active = allowed && identity !== null;
  const query = useQuery({
    queryKey: [SHARE_LINKS_KEY, ...identityKey(identity), scope],
    queryFn: ({ signal }) => (scope === "organization" ? api.shares.listOrganization(signal) : api.shares.listMine(signal)),
    enabled: active,
    refetchOnWindowFocus: true,
  });
  const tick = useLinkExpiryClock(query.data?.shares);
  const links = useMemo(
    () => (query.data ? activeLinks(query.data.shares, Date.now()) : []),
    // `tick` re-filters at the next expiry.
    [query.data, tick],
  );
  const { refetch } = query;
  return {
    status: queryStatus(query, scope !== null, state, active),
    links: active ? links : [],
    error: active ? query.error : null,
    refetch: useCallback(() => void refetch(), [refetch]),
  };
}

/**
 * Every active link on one path, by anyone in the workspace (both kinds; the
 * Share link tab shows only `download` rows), from `GET /api/shares/for-path`.
 * That route needs write access, so it is requested only for editors and
 * above with a resolved role; anyone else gets `idle` (viewers read their own
 * links from `useActiveShareLinks("mine")`). Keyed under the share-link root
 * with the identity, so revocations and creations through `useShareActions`
 * update and refresh it like the other link lists.
 */
export function useShareLinksForPath(path: string | null): ActiveShareLinks {
  const { identity, state } = useLinkCacheIdentity();
  useDropOtherIdentities(SHARE_LINKS_KEY, identity, state);
  const active = path !== null && identity !== null && isFileEditorRole(identity.role);
  const query = useQuery({
    queryKey: [SHARE_LINKS_KEY, ...identityKey(identity), "path", path],
    queryFn: ({ signal }) => api.shares.forPath(path!, signal),
    enabled: active,
    refetchOnWindowFocus: true,
  });
  const tick = useLinkExpiryClock(query.data?.shares);
  const links = useMemo(
    () => (query.data ? activeLinks(query.data.shares, Date.now()) : []),
    // `tick` re-filters at the next expiry.
    [query.data, tick],
  );
  const { refetch } = query;
  return {
    status: queryStatus(query, path !== null, state, active),
    links: active ? links : [],
    error: active ? query.error : null,
    refetch: useCallback(() => void refetch(), [refetch]),
  };
}

const GROUP_GRANTS_KEY = "group-grants";

export interface PathGroupGrants {
  status: PublicLinkQueryStatus;
  /** Groups whose read grant covers the path (the path itself, a folder
   *  above it or the whole root), by name. */
  groups: { id: string; name: string; memberCount: number; grantedPath: string }[];
  error: Error | null;
  refetch: () => void;
}

/**
 * Group grants covering a path on its root, for the Share & publish
 * dialog's Access tab. Requested only for owners and admins (Appendix A,
 * Data visibility); `null` root or path requests nothing. Keyed by identity.
 */
export function usePathGroupGrants(rootId: string | null, relativePath: string | null): PathGroupGrants {
  const { identity, state } = useLinkCacheIdentity();
  useDropOtherIdentities(GROUP_GRANTS_KEY, identity, state);
  const wanted = rootId !== null && relativePath !== null;
  const active = wanted && identity !== null && isManagerRole(identity.role);
  const query = useQuery({
    queryKey: [GROUP_GRANTS_KEY, ...identityKey(identity), rootId, relativePath],
    queryFn: async () => {
      const groups = await api.groups.list();
      const withAcls = await Promise.all(groups.map(async (group) => ({ group, acls: await api.groups.listAcls(group.id) })));
      const covers = (grant: string) =>
        grant === "" || relativePath === grant || relativePath!.startsWith(`${grant}/`);
      return withAcls.flatMap(({ group, acls }) => {
        const grant = acls
          .filter((acl) => acl.rootId === rootId && covers(acl.path))
          .sort((a, b) => b.path.length - a.path.length)[0];
        return grant ? [{ id: group.id, name: group.name, memberCount: group.memberCount, grantedPath: grant.path }] : [];
      });
    },
    enabled: active,
  });
  const { refetch } = query;
  return {
    status: queryStatus(query, wanted, state, active),
    groups: active ? query.data ?? [] : [],
    error: active ? query.error : null,
    refetch: useCallback(() => void refetch(), [refetch]),
  };
}

/** What a mutation changed, for `settlePublicLinkCaches`. Added rows are
 *  stored without their one-time token or URL. */
interface PublicLinkChange {
  removedId?: string;
  addedPage?: PublishedPage;
  addedLink?: ShareSummary;
}

const prepend = <T extends { id: string }>(rows: T[], row: T | undefined) =>
  row && !rows.some((existing) => existing.id === row.id) ? [row, ...rows] : rows;

const sameIdentity = (a: LinkCacheIdentity | null, b: LinkCacheIdentity | null) =>
  !!a && !!b && a.userId === b.userId && a.organizationId === b.organizationId && a.role === b.role;

/** A public-link mutation asked for while the signed-in identity (the live
 *  workspace role) is still resolving: refused, so its result always has an
 *  identity's cache to land in. ViewModels disable the commands meanwhile
 *  (`ready: false` on the actions). */
export class LinkIdentityPendingError extends Error {
  constructor() {
    super("Your workspace is still loading. Try again in a moment.");
    this.name = "LinkIdentityPendingError";
  }
}

/** The identity mutations run for: `ready` while one is resolved, and a
 *  stable reader of the current one, so a mutation captures its identity at
 *  the start and checks it is still current when it settles. */
function useMutationIdentity() {
  const { identity } = useLinkCacheIdentity();
  const ref = useRef(identity);
  ref.current = identity;
  const current = useCallback(() => ref.current, []);
  const start = useCallback(() => {
    const owner = ref.current;
    if (!owner) throw new LinkIdentityPendingError();
    return owner;
  }, []);
  return { ready: identity !== null, current, start };
}

/**
 * After a link was created, revoked, published or unpublished: stop reads
 * already in flight (they may predate the change), apply the change to the
 * cached lists of the identity that made it — so it shows even if the
 * following refresh fails or hangs — then refetch. If the signed-in identity
 * changed while the request ran, nothing is written; the lists are only
 * refetched. A link id is the same row in both lists, since a published page
 * is a `page`-kind link.
 */
async function settlePublicLinkCaches(
  client: QueryClientHandle,
  owner: LinkCacheIdentity,
  current: () => LinkCacheIdentity | null,
  change: PublicLinkChange = {},
) {
  const roots = [SHARE_LINKS_KEY, PUBLISHED_PAGES_KEY];
  await Promise.all(roots.map((root) => client.cancelQueries({ queryKey: [root] })));
  if (sameIdentity(owner, current())) {
    const shares = { queryKey: [SHARE_LINKS_KEY, ...identityKey(owner)] };
    const pages = { queryKey: [PUBLISHED_PAGES_KEY, ...identityKey(owner)] };
    const { removedId, addedPage, addedLink } = change;
    if (removedId !== undefined) {
      client.setQueriesData<ShareListing>(shares, (old) =>
        old && { ...old, shares: old.shares.filter((share) => share.id !== removedId) });
      client.setQueriesData<PublishListing>(pages, (old) =>
        old && { ...old, pages: old.pages.filter((page) => page.id !== removedId) });
    }
    if (addedPage) client.setQueriesData<PublishListing>(pages, (old) => old && { ...old, pages: prepend(old.pages, addedPage) });
    // A per-path list gains the link only when it is that path's.
    if (addedLink) {
      client.setQueriesData<ShareListing>(
        { ...shares, predicate: (query) => query.queryKey[4] !== "path" || query.queryKey[5] === addedLink.filePath },
        (old) => old && { ...old, shares: prepend(old.shares, addedLink) },
      );
    }
  }
  for (const root of roots) void client.invalidateQueries({ queryKey: [root] });
}

/** A revoke answered 404: the link is already gone (or no longer ours to
 *  end), so drop it from the lists at once — focus moves on as for a
 *  revoke — and let the refetch show what is really there. */
async function revokeLink<R>(
  client: QueryClientHandle,
  owner: LinkCacheIdentity,
  current: () => LinkCacheIdentity | null,
  id: string,
  call: () => Promise<R>,
): Promise<R> {
  try {
    const result = await call();
    await settlePublicLinkCaches(client, owner, current, { removedId: id });
    return result;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) await settlePublicLinkCaches(client, owner, current, { removedId: id });
    throw error;
  }
}

/** `api.shares` actions. Creating and revoking keep the shared link and
 *  published-page queries in step (per-path lists are read through
 *  `useShareLinksForPath`). `ready` is false while the identity resolves,
 *  when create and revoke are refused. */
export function useShareActions() {
  const client = useQueryClient();
  const { ready, current, start } = useMutationIdentity();
  const actions = useMemo(() => ({
    create: async (path: string, expiresInSeconds: number | null) => {
      const owner = start();
      const created = await api.shares.create(path, expiresInSeconds);
      await settlePublicLinkCaches(client, owner, current, { addedLink: { ...created, token: null, url: null } });
      return created;
    },
    revoke: async (id: string) => revokeLink(client, start(), current, id, () => api.shares.revoke(id)),
  }), [client, current, start]);
  return useMemo(() => ({ ...actions, ready }), [actions, ready]);
}

/** A profile save's answer, and whether the published pages (whose URLs
 *  follow the handle and domain) could be re-read after it. */
export interface PublishProfileSave {
  profile: PublishProfileResponse;
  pagesRefreshed: boolean;
}

/** `api.publish` actions for the publish dialog and Settings → Publishing,
 *  which read the list through `useLivePublishedPages`. Publishing,
 *  unpublishing and profile saves keep the shared queries in step: a save's
 *  answer is written into the cached profile at once (a remount never shows
 *  the old one), then the pages are re-read and the save reports whether
 *  that worked, since a handle or domain change rewrites every page's URL.
 *  `ready` is false while the identity resolves, when every mutation is
 *  refused. */
export function usePublishActions() {
  const client = useQueryClient();
  const { ready, current, start } = useMutationIdentity();
  const actions = useMemo(() => {
    const savingProfile = <A extends unknown[]>(call: (...args: A) => Promise<PublishProfileResponse>) =>
      async (...args: A): Promise<PublishProfileSave> => {
        const owner = start();
        const profile = await call(...args);
        // A read already in flight predates the save; it must not land after it.
        await client.cancelQueries({ queryKey: [PUBLISHED_PAGES_KEY] });
        if (!sameIdentity(owner, current())) {
          void client.invalidateQueries({ queryKey: [PUBLISHED_PAGES_KEY] });
          return { profile, pagesRefreshed: false };
        }
        const key = [PUBLISHED_PAGES_KEY, ...identityKey(owner)];
        client.setQueriesData<PublishListing>({ queryKey: key }, (old) => old && { ...old, ...profile, pages: old.pages });
        try {
          await client.refetchQueries({ queryKey: key }, { throwOnError: true });
          return { profile, pagesRefreshed: true };
        } catch {
          return { profile, pagesRefreshed: false };
        }
      };
    return {
      create: async (path: string, expiresInSeconds: number | null) => {
        const owner = start();
        const created = await api.publish.create(path, expiresInSeconds);
        const { token: _token, url: _url, ...page } = created;
        // A published page is also a `page`-kind link of its creator, so the
        // link lists (Notes, where it can be revoked while
        // billing is lapsed) gain it at once too. Its hash prefix is not in
        // the create response; the refetch brings it.
        const asLink: ShareSummary = {
          id: page.id,
          filePath: page.filePath,
          filename: page.filename,
          kind: "page",
          token: null,
          url: null,
          tokenPrefix: "",
          createdAt: page.createdAt,
          createdByUserId: owner.userId,
          expiresAt: page.expiresAt,
          revokedAt: null,
          accessCount: page.accessCount,
          lastAccessedAt: null,
        };
        await settlePublicLinkCaches(client, owner, current, { addedPage: page, addedLink: asLink });
        return created;
      },
      revoke: async (id: string) => revokeLink(client, start(), current, id, () => api.publish.revoke(id)),
      getProfile: api.publish.getProfile,
      setSlug: savingProfile(api.publish.setSlug),
      setCustomDomain: savingProfile(api.publish.setCustomDomain),
      verifyCustomDomain: savingProfile(api.publish.verifyCustomDomain),
      refreshCustomDomainRouting: savingProfile(api.publish.refreshCustomDomainRouting),
      setTemplate: savingProfile(api.publish.setTemplate),
    };
  }, [client, current, start]);
  return useMemo(() => ({ ...actions, ready }), [actions, ready]);
}


/** Notes-wire actions — graph reads that reseed the TanStack cache plus
 *  note-text access through the shared `["note-content", path]` query key
 *  (same key/staleTime as `useNoteContent`, so the kind-prober and the
 *  editor share one fetch). */
export function useNotesActions() {
  const queryClient = useQueryClient();
  return useMemo(() => bindToIdentity({
    /** Fresh graph read that also reseeds the cached `useNotesGraph`
     *  query — the workspace's debounced post-edit refresh. */
    refreshGraph: async (rootId: string, forceRefresh = false) => {
      const ticket = cacheWriteTicket();
      const fresh = await api.notes.graph(rootId, { forceRefresh });
      // Never seed another identity's — or a changed role's — cache with a
      // graph read under this one: the graph lists what the role may see.
      if (ticket.current()) queryClient.setQueryData(notesGraphQueryKey(rootId), fresh);
    },
    /** Cached note text for kind probing — no hook subscription. */
    noteText: (path: string) =>
      queryClient.fetchQuery(noteContentQueryOptions(path)),
    /** Explorer→note attach wire: server-side copy with a download+upload
     *  fallback for cross-root/agent pairs. See lib/notes/attach.ts. */
    copyIntoNoteAttachments: (
      noteDir: string,
      sourcePath: string,
      preferredName: string,
    ) =>
      // One attachment workflow for a workspace switch: refused while it
      // drains, else waited for whole (copy or download-and-upload).
      startWorkspaceWork("attachment", () =>
        copyIntoNoteAttachments(identityBoundAttachWire(identityEpoch()), noteDir, sourcePath, preferredName)),
    resolveAttachCopyWarnBytes: (opts?: {
      paths?: Array<string | null | undefined>;
    }) => resolveAttachCopyWarnBytes(ATTACH_WIRE, opts),
    insertExplorerFilesIntoNote: (opts: {
      editor: AttachEditor;
      notePath: string;
      noteDir: string;
      noteRootPath: string;
      files: AttachFileRef[];
      forceCopy?: boolean;
      caretAtEnd?: boolean;
      docLength?: number;
    }) => {
      const epoch = identityEpoch();
      // Waited for whole by a workspace switch, insertion into the note
      // included, so the switch's note flush then saves what it inserted.
      return startWorkspaceWork("attachment", () => insertExplorerFilesIntoNote({
        ...opts,
        wire: identityBoundAttachWire(epoch),
        isCurrent: () => isCurrentIdentityEpoch(epoch),
      }));
    },
  }, identityEpoch()), [queryClient]);
}

/** `api.stripe` — billing page, billing/plan/transactions cards, signup
 *  payment step. Returns the stable api sub-object; the hook exists so
 *  components don't import `lib/api` themselves. */
export function useBillingActions() {
  return api.stripe;
}

/** `api.org` — organization settings page and onboarding plan step. */
export function useOrgActions() {
  return api.org;
}

/** The shell's query key for the signed-in user's organizations, keyed by
 *  user and active organization so one identity's list never shows for
 *  another (docs/design/ui-refresh.md Appendix A, Identity). */
export function workspaceOrganizationsQueryKey(userId: string | null, organizationId: string | null) {
  return ["shell", "organizations", userId, organizationId] as const;
}

/**
 * The sidebar's workspace label (docs/design/ui-refresh.md § 4.2): the
 * user's organizations from Better Auth, which has no billing gate, so a
 * lapsed workspace still shows its name beside Settings → Billing
 * (Appendix A, Session). The workspace switcher (PR 16) builds on the
 * same list.
 */
export function useWorkspaceOrganizations({ userId, organizationId, enabled }: {
  userId: string | null;
  organizationId: string | null;
  enabled: boolean;
}) {
  return useQuery({
    queryKey: workspaceOrganizationsQueryKey(userId, organizationId),
    queryFn: () => api.org.list(),
    enabled: enabled && userId !== null,
    retry: false,
    staleTime: 60_000,
  });
}

/** Marks the shell's organization list stale after a workflow changed it (a
 *  rename or a new organization in Settings → Organization), so the sidebar
 *  shows the new name without a reload. */
export function useRefreshWorkspaceOrganizations() {
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: ["shell", "organizations"] }), [client]);
}

// --- Home (docs/design/ui-refresh.md § 5.1) ---

export type VersioningState = Awaited<ReturnType<typeof api.roots.getVersioning>>;

/** Every cached versioning read, whatever the identity: a change of a
 *  bucket's versioning refreshes all of them. */
export const ROOT_VERSIONING_QUERY_PREFIX = ["roots", "versioning"] as const;

/**
 * Bucket versioning for each R2/S3 volume. A manager-only read (the endpoint
 * requires root management): callers pass `enabled` only for managers, so
 * nothing is requested for anyone else (Appendix A, Data visibility).
 */
export function useRootVersioning(identity: WorkspaceIdentity, roots: readonly StorageRoot[], enabled: boolean) {
  const targets = roots.filter((root) => root.provider === "r2" || root.provider === "s3");
  const results = useQueries({
    queries: targets.map((root) => ({
      queryKey: [...ROOT_VERSIONING_QUERY_PREFIX, identity.userId, identity.organizationId, identity.role, root.id] as const,
      queryFn: () => api.roots.getVersioning(root.id),
      enabled: enabled && identity.userId !== null,
      retry: false,
      staleTime: 60_000,
    })),
  });
  const byRoot: Record<string, { state: VersioningState | undefined; failed: boolean }> = {};
  targets.forEach((root, index) => {
    const result = results[index];
    byRoot[root.id] = { state: result?.data, failed: !!result?.isError };
  });
  return byRoot;
}

/**
 * Enables or suspends a bucket's versioning (Settings → Storage), then marks
 * every cached versioning read stale so each consumer — Home's Storage
 * section included — shows the new state without a remount.
 */
export function useSetRootVersioning() {
  const client = useQueryClient();
  return useCallback(async (rootId: string, enabled: boolean) => {
    const result = await api.roots.setVersioning(rootId, enabled);
    void client.invalidateQueries({ queryKey: ROOT_VERSIONING_QUERY_PREFIX });
    return result;
  }, [client]);
}

/** How many audit events Home's Recent activity shows. */
export const RECENT_ACTIVITY_LIMIT = 6;

/** The newest audit events. Owner/admin only: callers pass `enabled` only
 *  for them (the endpoint refuses anyone else). */
export function useRecentActivity(identity: WorkspaceIdentity, enabled: boolean) {
  return useQuery({
    queryKey: ["home", "activity", identity.userId, identity.organizationId, identity.role] as const,
    queryFn: () => api.audit.list({ limit: RECENT_ACTIVITY_LIMIT }),
    enabled: enabled && identity.userId !== null,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
}

/** `api.roots` — onboarding root create, organization root list,
 *  access-dialog read-mode toggle, storage remove dialog. */
export function useRootActions() {
  return api.roots;
}

/** `api.groups` — org groups section and the access dialog's ACL rows. */
export function useGroupActions() {
  return api.groups;
}

/** `api.github` — the GitHub integration's account and connect ViewModels. */
export function useGitHubActions() {
  return api.github;
}

export function useIssueActions() {
  return api.issues;
}

/** `api.boards` — the Board directory, list and sidebar ViewModels. */
export function useBoardActions() {
  return api.boards;
}

/** App Admin tools and workspace audit log reads. */
export function useAdminActions() {
  return useMemo(() => ({
    userCounts: api.admin.userCounts,
    listUsers: api.admin.listUsers,
    agentReleases: api.agentReleases,
    audit: api.audit,
  }), []);
}

/** `api.agents` — storage agent tunnel dialog. */
export function useAgentActions() {
  return api.agents;
}

/** `api.auth` — auth config reads (login page, accept-invitation). */
export function useAuthActions() {
  return api.auth;
}

/** Top-level invitation endpoints — the accept-invitation page. */
export function useInvitationActions() {
  return useMemo(() => ({
    getInvitation: api.getInvitation,
    acceptInvitation: api.acceptInvitation,
    acceptInvitationOAuth: api.acceptInvitationOAuth,
  }), []);
}

/** `api.signup` — the /signup wizard's verification + intent + completion
 *  calls. Returns the stable api sub-object. */
export function useSignupActions() {
  return api.signup;
}

/** Public anonymous share endpoints — the /share/[token] landing page.
 *  The URL token is the only credential; runs without auth. */
export function usePublicShareActions() {
  return useMemo(() => ({
    info: api.shares.info,
    downloadUrl: api.shares.downloadUrl,
  }), []);
}

/** Public anonymous publish endpoints — the three published-note routes
 *  (/p/[token], /publish/[slug]/[note], /publish-domain/[note]). */
export function usePublicPublishActions() {
  return useMemo(() => ({
    content: api.publish.content,
    assetUrl: api.publish.assetUrl,
    contentBySlug: api.publish.contentBySlug,
    assetUrlBySlug: api.publish.assetUrlBySlug,
    contentByDomain: api.publish.contentByDomain,
    assetUrlByDomain: api.publish.assetUrlByDomain,
  }), []);
}

export function useSupportActions() {
  return api.support;
}

export function useAgentContextActions() {
  return api.agentContext;
}
