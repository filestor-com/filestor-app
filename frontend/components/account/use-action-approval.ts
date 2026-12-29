"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_TOKEN_ACTION_PROOF_ID_PATTERN, type ApiTokenActionApprovalDto, type ApiTokenActionReviewDto } from "@filestor/shared/api-tokens";
import type { ApiTokenLinkedAccount } from "@/lib/api";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useActionApprovalActions, useApiTokenActions } from "@/lib/hooks";
import { actionApprovalSummary } from "@/lib/action-approval-display";
import { forgetApprovalWrite, readApprovalWrite, rememberApprovalWrite, type ApprovalWrite } from "@/lib/action-approval-observation";
import { navigateTokenGoogle } from "@/lib/api-token-navigation";
import { tokenActionError } from "@/lib/api-token-ui";
import { ApiError } from "@/lib/api-error";

type Phase = "checking" | "review" | "authenticating" | "external" | "writing" | "blocked";
interface Flow {
  phase: Phase; request: ApiTokenActionApprovalDto | null; progress: ApiTokenActionReviewDto | null;
  accepted: boolean; message: string; unknown: ApprovalWrite | null;
}
const initial = (): Flow => ({ phase: "checking", request: null, progress: null, accepted: false, message: "", unknown: null });
const open = (r: ApiTokenActionApprovalDto | null) => !!r && ["pending", "approving"].includes(r.state) && Date.parse(r.expiresAt) > Date.now();
const same = (a: ApiTokenActionApprovalDto, b: ApiTokenActionApprovalDto) => a.id === b.id && a.operationId === b.operationId
  && JSON.stringify([a.organization, a.token, a.display, a.createdAt, a.selfDestructive]) === JSON.stringify([b.organization, b.token, b.display, b.createdAt, b.selfDestructive]);
const unknownMessage = "A consent write was sent but its response was not confirmed. Read status to inspect the outcome. Do not repeat it. A missing request or lost sign-in does not prove the action succeeded.";

export function useActionApproval(id: string) {
  const actions = useActionApprovalActions(), auth = useApiTokenActions(), session = useAppSession();
  const userId = session.data?.user.id ?? null, sessionId = session.data?.session?.id ?? null;
  const [, render] = useState(0), current = useRef<Flow>(initial());
  const owner = useRef({ id, userId, sessionId, boundUser: userId, pending: session.isPending, epoch: 0, live: true, busy: false, expectedAuth: false, changedAccount: false, settled: false });
  const controller = useRef<AbortController | null>(null), factorInput = useRef<HTMLInputElement>(null);
  const [methods, setMethods] = useState<{ accounts: ApiTokenLinkedAccount[]; google: boolean } | null>(null), [methodsError, setMethodsError] = useState(false);
  const clearFactor = () => { if (factorInput.current) factorInput.current.value = ""; };
  const bindFactorInput = useCallback((input: HTMLInputElement | null) => { if (!input && factorInput.current) factorInput.current.value = ""; factorInput.current = input; }, []);
  const publish = (next: Flow) => { current.current = next; render(n => n + 1); };
  function invalidate() { owner.current.epoch++; owner.current.busy = false; controller.current?.abort(); clearFactor(); }
  const binding = owner.current;
  if (binding.id !== id) { invalidate(); owner.current = { id, userId, sessionId, boundUser: userId, pending: session.isPending, epoch: binding.epoch, live: true, busy: false, expectedAuth: false, changedAccount: false, settled: false }; current.current = initial(); }
  else if (binding.userId !== userId || binding.sessionId !== sessionId || binding.pending !== session.isPending) {
    const samePerson = !userId || !binding.boundUser || userId === binding.boundUser;
    const firstBinding = !binding.settled && samePerson;
    const expected = samePerson && (binding.expectedAuth || current.current.progress?.phase === "mfa");
    if (!firstBinding && !expected) {
      invalidate(); binding.changedAccount ||= !samePerson;
      current.current = { ...current.current, phase: "blocked", accepted: false, progress: null,
        ...(!samePerson ? { request: null } : {}), message: !samePerson ? "The signed-in account changed. Open the request again with its owner." : "Session changed. Read status before continuing." };
    }
    if (userId && !binding.boundUser) binding.boundUser = userId;
    binding.userId = userId; binding.sessionId = sessionId; binding.pending = session.isPending;
  }
  if (!session.isPending) owner.current.settled = true;
  function begin(phase: Phase) {
    const own = owner.current;
    if (session.isPending || !AUTH_ENABLED || !new RegExp(API_TOKEN_ACTION_PROOF_ID_PATTERN).test(id) || !own.live || own.busy || own.changedAccount || own.id !== id) return null;
    own.busy = true; controller.current?.abort(); controller.current = new AbortController();
    const epoch = ++own.epoch;
    publish({ ...current.current, phase, message: current.current.unknown ? unknownMessage : "" });
    return { signal: controller.current.signal, valid: () => owner.current === own && own.live && own.epoch === epoch && !own.changedAccount,
      finish: () => { if (owner.current === own && own.epoch === epoch) { own.busy = false; own.expectedAuth = false; render(n => n + 1); } } };
  }
  function matchingProgress(value: Awaited<ReturnType<typeof actions.progress>>): ApiTokenActionReviewDto | null {
    return "purpose" in value && value.actionRequestId === id ? value : null;
  }
  function acceptRequest(request: ApiTokenActionApprovalDto, progress: ApiTokenActionReviewDto | null) {
    const old = current.current.request, changed = old && !same(old, request);
    publish({ ...current.current, request, progress, phase: "review", accepted: changed ? false : current.current.accepted,
      message: current.current.unknown ? unknownMessage : changed ? "The request details changed. Review them again before continuing." : "" });
    return !changed;
  }
  async function read(signal: AbortSignal) {
    const [detail, progress] = await Promise.allSettled([actions.get(id, signal), actions.progress(signal)]);
    const signed = progress.status === "fulfilled" ? matchingProgress(progress.value) : null;
    if (detail.status === "fulfilled") return { request: detail.value.request, progress: signed };
    if (signed?.phase === "mfa" && detail.reason instanceof ApiError && detail.reason.status === 401) return { request: null, progress: signed };
    throw detail.reason;
  }
  async function refresh() {
    const op = begin("checking"); if (!op) return;
    try {
      const observed = await read(op.signal); if (!op.valid()) return;
      const unknown = readApprovalWrite(id);
      current.current = { ...current.current, unknown };
      if (observed.request) acceptRequest(observed.request, observed.progress);
      else publish({ ...current.current, phase: "review", progress: observed.progress, accepted: false, message: "Complete the signed second-factor check, then review this action before approval." });
    } catch (error) { if (op.valid()) publish({ ...current.current, phase: "blocked", accepted: false, progress: null, message: current.current.unknown ? unknownMessage : tokenActionError(error) }); }
    finally { op.finish(); }
  }
  async function loadMethods() {
    const own = owner.current, epoch = own.epoch;
    if (!own.userId || !own.sessionId) return;
    setMethods(null); setMethodsError(false);
    try {
      const [accounts, config] = await Promise.all([auth.accounts(), auth.methods()]);
      if (owner.current === own && own.live && own.epoch === epoch) {
        if (!config.authEnabled) throw new Error(); setMethods({ accounts, google: config.googleAuthEnabled });
      }
    } catch { if (owner.current === own && own.live && own.epoch === epoch) setMethodsError(true); }
  }
  const canAct = () => !session.isPending && !current.current.unknown && !!owner.current.userId && !!owner.current.sessionId && !owner.current.changedAccount;
  function dispatched(kind: ApprovalWrite) {
    if (!rememberApprovalWrite(id, kind)) throw new Error("Cannot retain an uncertain-write receipt");
    current.current = { ...current.current, unknown: kind };
  }
  function confirmed() { forgetApprovalWrite(id); current.current = { ...current.current, unknown: null }; }
  function writeFailed(error: unknown) {
    // These projected HTTP refusals establish rejection, even without a known
    // error code. Timeouts, 5xx and malformed success remain ambiguous.
    if (error instanceof ApiError && [400, 401, 402, 403, 404, 409, 422, 429].includes(error.status)) confirmed();
    publish({ ...current.current, phase: "blocked", accepted: false, progress: null,
      message: current.current.unknown ? unknownMessage : tokenActionError(error) });
  }
  async function start() {
    const shown = current.current;
    if (!canAct() || !shown.accepted || !open(shown.request) || !actionApprovalSummary(shown.request!)) return;
    const op = begin("writing"); if (!op) return;
    try {
      const fresh = await actions.get(id, op.signal); if (!op.valid()) return;
      if (!same(shown.request!, fresh.request) || !open(fresh.request)) { acceptRequest(fresh.request, null); return; }
      dispatched("start"); const progress = await actions.start(id, op.signal); if (!op.valid()) return;
      confirmed(); publish({ ...current.current, phase: "review", progress, message: "" });
    } catch (error) { if (op.valid()) writeFailed(error); }
    finally { op.finish(); }
  }
  async function verify(kind: "password" | "google" | "totp" | "backup", value: string) {
    const shown = current.current, expected = shown.progress;
    const factor = kind === "totp" || kind === "backup";
    if (shown.phase !== "review" || shown.unknown || !expected || (!shown.accepted && !(factor && !shown.request))) return;
    if (factor ? expected.phase !== "mfa" : expected.phase !== "intent") return;
    if (kind === "password" && (!session.data?.user.email || !methods?.accounts.some(row => row.providerId === "credential"))) return;
    if (kind === "google" && (!methods?.google || !methods.accounts.some(row => row.providerId === "google" && row.id === value))) return;
    const op = begin("authenticating"); if (!op) return;
    clearFactor();
    try {
      const progress = matchingProgress(await actions.progress(op.signal));
      if (!op.valid()) return;
      if (!progress || progress.phase !== expected.phase) { publish({ ...current.current, phase: "blocked", accepted: false, progress, message: "Verification changed or was superseded. Read status." }); return; }
      owner.current.expectedAuth = true;
      const result = kind === "password" ? await auth.password(session.data!.user.email, value, op.signal)
        : kind === "google" ? await auth.google(value, op.signal) : kind === "totp" ? await auth.totp(value, op.signal) : await auth.backup(value, op.signal);
      value = ""; if (!op.valid()) return;
      if (result.kind === "googleNavigation") { publish({ ...current.current, phase: "external" }); navigateTokenGoogle(result.url); return; }
      await session.refetch();
      const observed = await read(op.signal); if (!op.valid()) return;
      if (observed.request) acceptRequest(observed.request, observed.progress);
      else publish({ ...current.current, phase: "review", progress: observed.progress });
    } catch (error) {
      value = ""; if (!op.valid()) return;
      try {
        const progress = matchingProgress(await actions.progress(op.signal)); if (!op.valid()) return;
        publish({ ...current.current, progress, phase: progress ? "review" : "blocked", message: tokenActionError(error) });
      } catch { if (op.valid()) publish({ ...current.current, phase: "blocked", progress: null, message: tokenActionError(error) }); }
    } finally { value = ""; op.finish(); }
  }
  async function decide(kind: "approve" | "deny" | "denyRevoke") {
    const shown = current.current, request = shown.request;
    if (!canAct() || !request) return;
    if (kind === "approve" && (!shown.accepted || !open(request) || !actionApprovalSummary(request) || shown.progress?.phase !== "verified")) return;
    const op = begin("writing"); if (!op) return;
    try {
      const fresh = await actions.get(id, op.signal); if (!op.valid()) return;
      if (!same(request, fresh.request)) { acceptRequest(fresh.request, null); return; }
      if (kind === "approve") {
        const progress = matchingProgress(await actions.progress(op.signal)); if (!op.valid()) return;
        if (!open(fresh.request) || progress?.phase !== "verified" || !progress.proofExpiresAt || Date.parse(progress.proofExpiresAt) <= Date.now()) {
          publish({ ...current.current, phase: "review", request: fresh.request, progress, accepted: false, message: "Fresh verification is no longer valid. Read status and review again." }); return;
        }
      }
      dispatched(kind);
      const result = kind === "approve" ? await actions.approve(id, op.signal) : await actions.deny(id, kind === "denyRevoke", op.signal);
      if (!op.valid()) return;
      if (result.operationId !== request.operationId || !result.expiresAt) throw new Error();
      confirmed(); publish({ ...current.current, phase: "review", request: { ...fresh.request, state: result.state, expiresAt: result.expiresAt }, progress: null, accepted: false,
        message: kind === "denyRevoke" ? "The server confirmed token revocation. The observed request state is below; an action already redeemed cannot be undone." : "The server confirmed the request state below." });
    } catch (error) { if (op.valid()) writeFailed(error); }
    finally { op.finish(); }
  }
  useEffect(() => {
    owner.current.live = true;
    current.current = { ...current.current, unknown: readApprovalWrite(id) };
    if (AUTH_ENABLED && new RegExp(API_TOKEN_ACTION_PROOF_ID_PATTERN).test(id)) { if (!session.isPending) void refresh(); }
    else publish({ ...initial(), phase: "blocked", message: "Action approvals aren't available for this request." });
    const hide = () => { invalidate(); publish({ ...current.current, phase: "blocked", accepted: false, message: current.current.unknown ? unknownMessage : "Read status before continuing." }); };
    const focus = () => { if (!factorInput.current?.value && !owner.current.busy) void refresh(); };
    window.addEventListener("pagehide", hide); window.addEventListener("pageshow", focus); window.addEventListener("focus", focus);
    return () => { owner.current.live = false; invalidate(); window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", focus); window.removeEventListener("focus", focus); };
  }, [id]);
  useEffect(() => { if (!session.isPending && !owner.current.busy && current.current.phase === "checking") void refresh(); }, [userId, sessionId, session.isPending]);
  useEffect(() => { setMethods(null); if (current.current.phase === "review" && current.current.progress?.phase === "intent") void loadMethods(); }, [current.current.phase, current.current.progress?.phase, userId, sessionId]);
  useEffect(() => {
    const request = current.current.request, progress = current.current.progress;
    const deadline = Math.min(request ? Date.parse(request.expiresAt) : Infinity, progress?.proofExpiresAt ? Date.parse(progress.proofExpiresAt) : Infinity);
    if (!Number.isFinite(deadline)) return;
    const timer = setTimeout(() => { if (current.current.request === request && current.current.progress === progress) { clearFactor(); publish({ ...current.current, accepted: false, message: "The request or verification deadline passed. Read status." }); } }, Math.min(Math.max(0, deadline - Date.now()), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [current.current.request, current.current.progress]);
  const flow = current.current, summary = flow.request ? actionApprovalSummary(flow.request) : null;
  const canReview = canAct() && !owner.current.busy && !flow.accepted && !!summary && open(flow.request);
  const canApprove = canAct() && !owner.current.busy && flow.phase === "review" && flow.accepted && !!summary && open(flow.request)
    && flow.progress?.phase === "verified" && !!flow.progress.proofExpiresAt && Date.parse(flow.progress.proofExpiresAt) > Date.now();
  const reauth = { flow: { phase: flow.phase, accepted: flow.accepted || (!flow.request && flow.progress?.phase === "mfa"), review: flow.progress },
    factorInput, bindFactorInput, verify, methods, methodsError, loadMethods,
    passwordAvailable: !!methods?.accounts.some(row => row.providerId === "credential"), googleAccounts: methods?.google ? methods.accounts.filter(row => row.providerId === "google") : [] };
  const platform = !!flow.request && ["agentReleases.publish", "agentReleases.delete", "audit.updateRetention"].includes(flow.request.operationId);
  return { flow, summary, reauth, platform, viewer: session.data?.user.email ?? userId, busy: owner.current.busy, userId, sessionId, canApprove, canReview, methods, methodsError, factorInput, bindFactorInput,
    passwordAvailable: !!methods?.accounts.some(row => row.providerId === "credential"), googleAccounts: methods?.google ? methods.accounts.filter(row => row.providerId === "google") : [],
    refresh, loadMethods, start, verify, approve: () => decide("approve"), deny: (revoke: boolean) => decide(revoke ? "denyRevoke" : "deny"),
    accept: () => { if (canReview) publish({ ...flow, accepted: true }); },
    canStart: canAct() && !owner.current.busy && flow.accepted && !!summary && open(flow.request) && !flow.progress,
    canDeny: canAct() && !owner.current.busy && !!flow.request,
  };
}
export type ActionApprovalViewModel = ReturnType<typeof useActionApproval>;
