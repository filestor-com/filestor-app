"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AUTH_ENABLED } from "@/lib/auth-client";
import { enterTokenReview } from "@/lib/api-token-navigation";
import { ApiError, ApiTokenOriginMismatchError } from "@/lib/api-error";
import { useApiTokenQueries, useApiTokenActions } from "@/lib/hooks";
import { API_TOKEN_DEFAULT_SCOPES, API_TOKEN_SCOPE_PRESENTATIONS, availableWiderBoundaries, derivePresetOptions, deriveTokenScopeOptions, type TokenPresetId, unmetScopePartners, validateApiTokenDraft, tokenActionError, type ApiTokenDraft, type ApiTokenSelection, type TokenBoundary } from "@/lib/api-token-ui";
import { useApiTokenRows } from "./use-api-token-row";
import type { ApiTokenMetadataDto, ApiTokenScope } from "@filestor/shared/api-tokens";

export interface ApiTokenOwner { userId: string; sessionId: string | null; activeOrganizationId: string | null; }
/** `boundaries` holds the wider sections explicitly opted into for this draft;
 *  it starts empty and is never inferred from the role or selected scopes. */
interface DraftState { owner: string; value: ApiTokenDraft; boundaries: readonly TokenBoundary[]; customExpiry: boolean; localExpiry: string; preview: ApiTokenSelection | null; }
const boundaryOf = (scope: string) => (API_TOKEN_SCOPE_PRESENTATIONS as Record<string, { boundary: TokenBoundary } | undefined>)[scope]?.boundary;
export function useApiTokens(owner: ApiTokenOwner) {
  const actions = useApiTokenActions();
  const identity = JSON.stringify([owner.userId, owner.sessionId]);
  const admission = useRef({ identity, userId: owner.userId, epoch: 0, live: true, busy: false, unknown: false, message: "" });
  const [, renderAdmission] = useState(0);
  const unknownAdmission = "Starting verification couldn't be confirmed. Check the pending request before starting another.";
  if (admission.current.identity !== identity) {
    const previous = admission.current;
    const unknown = previous.userId === owner.userId && (previous.busy || previous.unknown);
    admission.current = { identity, userId: owner.userId, epoch: previous.epoch + 1, live: true, busy: false, unknown, message: unknown ? unknownAdmission : "" };
  }
  const admissionBinding = admission.current;
  const admissionStatus = { identity, busy: admissionBinding.busy, unknown: admissionBinding.unknown, message: admissionBinding.message };
  function interruptAdmission() {
    admissionBinding.unknown ||= admissionBinding.busy;
    admissionBinding.epoch += 1; admissionBinding.busy = false;
    if (admissionBinding.unknown) admissionBinding.message = unknownAdmission;
  }
  useEffect(() => {
    admissionBinding.live = true;
    const hide = () => { interruptAdmission(); renderAdmission(value => value + 1); };
    window.addEventListener("pagehide", hide);
    return () => { admissionBinding.live = false; interruptAdmission(); window.removeEventListener("pagehide", hide); };
  }, [admissionBinding]);
  const [draftState, setDraftState] = useState<DraftState | null>(null);
  const [, updateClock] = useState(0);
  const explicit = draftState?.owner === identity ? draftState : null;
  const queries = useApiTokenQueries(owner.userId, owner.sessionId, explicit?.value.organizationId || null, AUTH_ENABLED);
  const mode = queries.context.data;
  const teamRequired = mode === "required" && !!explicit?.value.scopes.some(scope => /^(files|issues|boards):/.test(scope));
  // Required access is derived, so removing the last covered operation restores the explicit choices.
  const draft = teamRequired && explicit && !explicit.value.scopes.includes("context:team:read")
    ? { ...explicit, value: { ...explicit.value, scopes: [...explicit.value.scopes, "context:team:read"] } } : explicit;
  useEffect(() => { setDraftState(null); }, [identity]);
  // Each state names its cause (docs/design/api-token-creation-simplified.md § 5):
  // the routes are absent while the operator switch is off (404), and a page
  // open at another address than the server's is refused as such.
  const availability = !AUTH_ENABLED ? "unavailable" : queries.metadata.error instanceof ApiError && queries.metadata.error.status === 404 ? "unavailable"
    : queries.metadata.error instanceof ApiTokenOriginMismatchError ? "wrongOrigin"
    : queries.metadata.error ? "loadError" : queries.metadata.isSuccess ? "ready" : "loading";
  const appOrigin = queries.metadata.error instanceof ApiTokenOriginMismatchError ? queries.metadata.error.appOrigin : null;
  const rows = useMemo(() => {
    const unique = new Map<string, ApiTokenMetadataDto & { observation: number }>();
    for (const page of queries.metadata.data?.pages ?? []) for (const row of page.items) unique.set(row.id, { ...row, observation: page.observation });
    return [...unique.values()];
  }, [queries.metadata.data]);
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (timer !== undefined) clearTimeout(timer);
      const now = Date.now();
      const next = rows.reduce((nearest, row) => {
        const expiry = Date.parse(row.expiresAt);
        return !row.revokedAt && expiry > now ? Math.min(nearest, expiry) : nearest;
      }, Infinity);
      // Browser timeouts are signed 32-bit milliseconds. Long lifetimes wake
      // at the safe bound and recompute instead of overflowing into a loop.
      if (Number.isFinite(next)) timer = setTimeout(refreshClock, Math.min(next - now, 2_147_483_647));
    };
    const refreshClock = () => { if (live) { updateClock(value => value + 1); schedule(); } };
    const onVisible = () => { if (document.visibilityState === "visible") refreshClock(); };
    schedule();
    window.addEventListener("focus", refreshClock);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      if (timer !== undefined) clearTimeout(timer);
      window.removeEventListener("focus", refreshClock);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [identity, rows]);
  const organizations = queries.organizations.data ?? [];
  const linkedAccountState = queries.accounts.isSuccess && !queries.accounts.error && !queries.accounts.isFetching
    ? queries.accounts.data.length ? "ready" : "empty" : "unknown";
  const prerequisiteReady = availability === "ready" && !queries.metadata.isFetching && queries.organizations.isSuccess && !queries.organizations.error && !queries.organizations.isFetching
    && queries.config.isSuccess && !queries.config.error && queries.config.data.authEnabled && !queries.config.isFetching && linkedAccountState !== "unknown";
  /** Why New token preview is unavailable, naming the read it waits on or
   *  that failed; null when it is available or the card already says why. */
  const previewBlockedReason = prerequisiteReady || availability !== "ready" ? null
    : queries.organizations.error ? "Couldn't load your workspaces. Retry to create a token."
    : queries.config.error ? "Couldn't load this server's sign-in settings. Retry to create a token."
    : queries.accounts.error ? "Couldn't load your sign-in methods. Retry to create a token."
    : queries.config.isSuccess && !queries.config.data.authEnabled ? "Sign-in is turned off on this server, so tokens can't be created."
    : "Loading your workspaces and sign-in methods…";
  const selectedMember = prerequisiteReady && !!draft?.value.organizationId && organizations.some(org => org.id === draft.value.organizationId);
  const role = selectedMember && queries.context.isSuccess && !queries.context.isFetching && queries.role.isSuccess && !queries.role.error && !queries.role.isFetching ? queries.role.data : null;
  const widerBoundaries = availableWiderBoundaries();
  const scopes = deriveTokenScopeOptions(role, undefined, draft?.boundaries ?? [])
    .filter(row => row.scope !== "context:team:read" || !!mode || !!explicit?.value.scopes.includes(row.scope))
    .map(row => row.scope === "context:team:read" && !mode ? { ...row, selectable: false } : row);
  // Presets respect the role and server version through the same options (T2).
  const presets = derivePresetOptions(scopes, draft?.value.scopes ?? []);
  const validation = draft ? validateApiTokenDraft(draft.value, Date.now()) : null;
  const disallowed = !!draft?.value.scopes.some(scope => !scopes.find(row => row.scope === scope)?.selectable);
  const canPreview = !!draft && prerequisiteReady && selectedMember && role !== null && !disallowed && validation?.valid === true;
  const preview = canPreview && draft?.preview && validation?.selection &&
    JSON.stringify(draft.preview.scopes) === JSON.stringify(validation.selection.scopes) ? draft.preview : null;
  function update(change: Partial<ApiTokenDraft>) {
    if (admissionBinding.busy || admissionBinding.unknown) return;
    if (change.organizationId !== undefined && change.organizationId !== explicit?.value.organizationId) {
      change = { ...change, scopes: explicit?.value.scopes.filter(scope => !scope.startsWith("context:")) };
    }
    setDraftState(previous => previous?.owner === identity ? { ...previous, value: { ...previous.value, ...change }, preview: null } : null);
  }
  function openDraft() {
    if (!prerequisiteReady) return;
    const organizationId = organizations.some(org => org.id === owner.activeOrganizationId) ? owner.activeOrganizationId! : "";
    setDraftState({ owner: identity, value: { organizationId, name: "", scopes: [...API_TOKEN_DEFAULT_SCOPES] }, boundaries: [], customExpiry: false, localExpiry: "", preview: null });
  }
  /** Explicit wider-section opt-in. Turning a section off removes every grant
   *  in it from the draft, so no wider grant survives without the opt-in. */
  function toggleBoundary(boundary: TokenBoundary, checked: boolean) {
    if (admissionBinding.busy || admissionBinding.unknown) return;
    if (checked && !widerBoundaries.includes(boundary)) return;
    setDraftState(previous => {
      if (!previous || previous.owner !== identity) return null;
      const boundaries = checked ? [...new Set([...previous.boundaries, boundary])] : previous.boundaries.filter(value => value !== boundary);
      const scopes = checked ? previous.value.scopes : previous.value.scopes.filter(scope => boundaryOf(scope) !== boundary);
      return { ...previous, boundaries, value: { ...previous.value, scopes }, preview: null };
    });
  }
  function setCustomExpiry(customExpiry: boolean, localExpiry = draft?.localExpiry ?? "") {
    if (admissionBinding.busy || admissionBinding.unknown) return;
    setDraftState(previous => {
      if (!previous || previous.owner !== identity) return null;
      const date = new Date(localExpiry), expiresAt = Number.isFinite(date.getTime()) ? date.toISOString() : "";
      return { ...previous, customExpiry, localExpiry, preview: null,
        value: { ...previous.value, expiresAt: customExpiry ? expiresAt : undefined } };
    });
  }
  /** A template replaces custom grants. Only the separate context opt-in survives. */
  function applyPreset(id: TokenPresetId) {
    const preset = presets.find(option => option.id === id);
    if (!preset?.selectable || admissionBinding.busy || admissionBinding.unknown) return;
    setDraftState(previous => {
      if (!previous || previous.owner !== identity) return null;
      const scopes = [...preset.scopes];
      for (const scope of ["context:read", "context:team:read"] as const) {
        if (previous.value.scopes.includes(scope)) scopes.push(scope);
      }
      return { ...previous, value: { ...previous.value, scopes }, boundaries: [], preview: null };
    });
  }
  function toggleScope(scope: string, checked: boolean) {
    if (checked && !scopes.find(row => row.scope === scope)?.selectable) return;
    if (scope === "context:team:read" && teamRequired) return;
    update({ scopes: checked ? [...new Set([...(explicit?.value.scopes ?? []), scope])] : explicit?.value.scopes.filter(value => value !== scope) ?? [] });
  }
  function reviewDraft() {
    if (!draft || !prerequisiteReady || !selectedMember || role === null || disallowed) return;
    const reviewed = validateApiTokenDraft(draft.value, Date.now());
    updateClock(value => value + 1);
    setDraftState(previous => previous?.owner === identity ? { ...previous, preview: reviewed.selection } : null);
  }
  async function startVerification() {
    if (!draft || !preview || !canPreview || admissionBinding.unknown || admissionBinding.busy || !admissionBinding.live || admission.current !== admissionBinding) return;
    const checked = validateApiTokenDraft(draft.value, Date.now());
    if (!checked.selection) { updateClock(value => value + 1); return; }
    admissionBinding.busy = true; const epoch = ++admissionBinding.epoch;
    const current = () => admissionBinding.live && admission.current === admissionBinding && admissionBinding.epoch === epoch;
    admissionBinding.message = "Starting verification…"; renderAdmission(value => value + 1);
    try {
      await actions.start(checked.selection);
      if (current()) enterTokenReview();
    } catch (error) {
      if (current()) {
        admissionBinding.unknown = !(error instanceof ApiError && error.status >= 400 && error.status < 500);
        if (error instanceof ApiError && error.status === 403) {
          setDraftState(previous => previous ? { ...previous, preview: null } : null);
          void queries.context.refetch();
        }
        admissionBinding.message = admissionBinding.unknown ? unknownAdmission : tokenActionError(error);
      }
    } finally { if (current()) { admissionBinding.busy = false; renderAdmission(value => value + 1); } }
  }
  function closeDraft() {
    interruptAdmission(); setDraftState(null); renderAdmission(value => value + 1);
  }
  const refresh = () => { setDraftState(previous => previous ? { ...previous, preview: null } : null); void queries.refresh(); };
  const rowActions = useApiTokenRows(rows, owner, refresh);
  const workspaceName = (id: string) => organizations.find(org => org.id === id)?.name ?? `Workspace ${id}`;
  const presentedRows = rows.map(row => ({ ...row, status: row.revokedAt ? { label: "Revoked", at: row.revokedAt }
    : Date.parse(row.expiresAt) <= Date.now() ? { label: "Expired", at: row.expiresAt } : { label: "Not revoked · expires", at: row.expiresAt } }));
  const showMetadata = queries.metadata.data !== undefined;
  return { availability, appOrigin, previewBlockedReason, rows: presentedRows, updatedAt: queries.metadata.dataUpdatedAt, organizations, workspaceName, showMetadata,
    staleMetadata: showMetadata && availability !== "ready", linkedAccountState,
    draft, teamRequired, scopes, presets, widerBoundaries, role, preview, validation, canPreview, prerequisiteReady, disallowed,
    previewIncludesAccount: !!preview?.scopes.some((scope: ApiTokenScope) => boundaryOf(scope) === "account"),
    unmetPartners: unmetScopePartners(draft?.value.scopes ?? []),
    prerequisiteError: !!queries.organizations.error || !!queries.config.error || !!queries.accounts.error,
    roleError: !!queries.role.error || !!queries.context.error, rolePending: !!draft?.value.organizationId && (queries.role.isFetching || queries.context.isFetching),
    hasMore: !!queries.metadata.hasNextPage, loadingMore: queries.metadata.isFetchingNextPage, refreshing: queries.metadata.isFetching,
    admissionStatus,
    rowActions, startVerification, checkAdmission: enterTokenReview, openDraft, closeDraft, update, setCustomExpiry, applyPreset, toggleScope, toggleBoundary, reviewDraft,
    refresh,
    retryRole: () => { void queries.context.refetch(); void queries.role.refetch(); }, loadMore: () => { if (!queries.metadata.isFetching) void queries.metadata.fetchNextPage(); } };
}
export type ApiTokensViewModel = ReturnType<typeof useApiTokens>;
