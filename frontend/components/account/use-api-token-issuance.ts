"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useApiTokenActions } from "@/lib/hooks";
import { navigateTokenGoogle } from "@/lib/api-token-navigation";
import { ApiError } from "@/lib/api-error";
import { sameTokenReview, tokenActionError } from "@/lib/api-token-ui";
import { copyToClipboard } from "@/lib/clipboard";
import type { ApiTokenReviewDto } from "@filestor/shared/api-tokens";
import type { ApiTokenLinkedAccount } from "@/lib/api";

type Phase = "checking" | "review" | "authenticating" | "external" | "creating" | "revealing" | "blocked" | "createUnknown" | "canceling" | "cancelUnknown" | "done";
interface Flow { phase: Phase; review: ApiTokenReviewDto | null; accepted: boolean; message: string; }
const emptyFlow = (): Flow => ({ phase: "checking", review: null, accepted: false, message: "" });
const CANCEL_UNKNOWN = "Cancellation couldn't be confirmed. This request is disabled here. Return to your tokens before starting again.";
const CREATE_UNKNOWN = "Creation couldn't be confirmed. A token may have been created. Refresh the list and revoke an unreceived token before creating another.";

export function useApiTokenIssuance() {
  const actions = useApiTokenActions(), session = useAppSession();
  const userId = session.data?.user.id ?? null, sessionId = session.data?.session.id ?? null;
  const boundUserId = useRef(userId);
  const owner = useRef({ userId, sessionId, epoch: 0, live: true, busy: false, kind: "", dispatched: null as "create" | "cancel" | null, expectedAuth: false, recheck: false, settled: false });
  const [flow, setFlow] = useState<Flow>(emptyFlow), flowRef = useRef(flow);
  const [methods, setMethods] = useState<{ accounts: ApiTokenLinkedAccount[]; google: boolean } | null>(null);
  const [methodsError, setMethodsError] = useState(false), [copied, setCopied] = useState("");
  const secret = useRef<string | null>(null), secretInput = useRef<HTMLInputElement>(null), dialog = useRef<HTMLDialogElement>(null);
  const factorInput = useRef<HTMLInputElement>(null), copyEpoch = useRef(0), controller = useRef<AbortController | null>(null);
  const bindSecretInput = useCallback((node: HTMLInputElement | null) => { if (!node && secretInput.current) secretInput.current.value = ""; secretInput.current = node; }, []);
  const bindFactorInput = useCallback((node: HTMLInputElement | null) => { if (!node && factorInput.current) factorInput.current.value = ""; factorInput.current = node; }, []);
  const opener = useRef<HTMLElement | null>(null), heading = useRef<HTMLHeadingElement>(null);
  const clearSensitive = () => {
    copyEpoch.current += 1;
    secret.current = null;
    if (secretInput.current) secretInput.current.value = "";
    if (factorInput.current) factorInput.current.value = "";
    // Synchronously clear any helper fallback field before a bfcache snapshot.
    dialog.current?.querySelectorAll("textarea").forEach(input => { input.value = ""; input.remove(); });
  };
  const publish = (next: Flow) => { flowRef.current = next; setFlow(next); };
  // These facts survive invalidating a request in this document. Aborting or
  // dropping its response cannot establish whether a dispatched write committed.
  function interruptedFlow(message: string): Flow {
    const current = flowRef.current;
    if (current.phase === "createUnknown" || owner.current.dispatched === "create") return { ...current, phase: "createUnknown", accepted: false, message: CREATE_UNKNOWN };
    if (current.phase === "cancelUnknown" || owner.current.dispatched === "cancel") return { ...current, phase: "cancelUnknown", accepted: false, message: CANCEL_UNKNOWN };
    if (current.phase === "done") return current;
    if (current.phase === "revealing") return { ...current, phase: "done", accepted: false, message: "The token secret is no longer available here. Check your token metadata." };
    return { ...current, phase: "blocked", accepted: false, message };
  }
  // Owner checks happen during render so old sensitive DOM cannot survive until an effect.
  // A full-document load starts with the session still pending; its first
  // settled value is the initial binding, not a session change.
  const initialBinding = !owner.current.settled && owner.current.userId === null && owner.current.sessionId === null;
  if (initialBinding && userId) { boundUserId.current = userId; owner.current.userId = userId; owner.current.sessionId = sessionId; }
  else if (owner.current.userId !== userId || owner.current.sessionId !== sessionId) {
    const samePerson = !userId || !boundUserId.current || userId === boundUserId.current;
    if (!boundUserId.current && userId) boundUserId.current = userId;
    const acceptedContinuation = samePerson && (owner.current.expectedAuth || (flowRef.current.phase === "review" && flowRef.current.review?.phase === "mfa"));
    if (!samePerson || !acceptedContinuation) {
      const interrupted = interruptedFlow("Session changed. Refresh verification status.");
      owner.current.epoch += 1; owner.current.busy = false; owner.current.dispatched = null; controller.current?.abort(); clearSensitive();
      owner.current.recheck = samePerson;
      flowRef.current = samePerson ? interrupted : { ...emptyFlow(), phase: "blocked", message: "The signed-in account changed. Start again." };
      dialog.current?.close();
    }
    owner.current.userId = userId; owner.current.sessionId = sessionId;
  }
  if (!session.isPending) owner.current.settled = true;
  const displayed = flowRef.current;
  function begin(kind: string) {
    const current = owner.current;
    if (!AUTH_ENABLED || !current.live || current.busy) return null;
    // After a different account signs in, this document never acts again.
    if (boundUserId.current && current.userId && boundUserId.current !== current.userId) return null;
    current.busy = true; current.kind = kind; current.dispatched = null;
    controller.current?.abort(); const abort = new AbortController(); controller.current = abort;
    const epoch = ++current.epoch, boundUser = boundUserId.current;
    const valid = () => current.live && current.epoch === epoch && (!boundUser || !current.userId || boundUser === current.userId);
    return { signal: abort.signal, valid, finish: () => { if (current.live && current.epoch === epoch) { current.busy = false; current.kind = ""; current.dispatched = null; current.expectedAuth = false; } } };
  }
  function acceptReview(review: ApiTokenReviewDto): boolean {
    const previous = flowRef.current.review;
    if (previous && !sameTokenReview(previous, review)) {
      clearSensitive(); publish({ ...flowRef.current, phase: "blocked", accepted: false, message: "Another token request replaced this one. Return to your tokens and start again." }); return false;
    }
    if (review.phase === "verified" && (!review.proofExpiresAt || Date.parse(review.proofExpiresAt) <= Date.now())) {
      publish({ ...flowRef.current, review, phase: "blocked", accepted: false, message: "Verification expired. Start again." }); return false;
    }
    publish({ review: Object.freeze({ ...review, scopes: Object.freeze([...review.scopes]) }), accepted: flowRef.current.accepted, phase: "review", message: "" });
    return true;
  }
  async function refresh() {
    if (["revealing", "createUnknown", "cancelUnknown", "done"].includes(flowRef.current.phase)) return;
    const op = begin("read"); if (!op) return;
    setMethods(null);
    publish({ ...flowRef.current, phase: "checking", message: "" });
    try { const review = await actions.review(op.signal); if (op.valid()) acceptReview(review); }
    catch (error) { if (op.valid()) { clearSensitive(); publish({ ...flowRef.current, phase: "blocked", accepted: false, message: tokenActionError(error) }); } }
    finally { op.finish(); }
  }
  async function loadMethods() {
    if (!userId || !sessionId || !AUTH_ENABLED) return;
    const epoch = owner.current.epoch, person = userId, sid = sessionId;
    setMethods(null); setMethodsError(false);
    try {
      const [accounts, config] = await Promise.all([actions.accounts(), actions.methods()]);
      if (owner.current.live && epoch === owner.current.epoch && owner.current.userId === person && owner.current.sessionId === sid) {
        if (!config.authEnabled) throw new Error();
        setMethods({ accounts, google: config.googleAuthEnabled });
      }
    } catch { if (owner.current.live && owner.current.userId === person && owner.current.sessionId === sid) setMethodsError(true); }
  }
  useEffect(() => {
    owner.current.live = true;
    if (AUTH_ENABLED) void refresh(); else publish({ ...emptyFlow(), phase: "blocked", message: "API tokens aren't available on this server." });
    const hide = () => {
      const interrupted = interruptedFlow("Refresh verification status before continuing.");
      owner.current.epoch += 1; owner.current.busy = false; owner.current.dispatched = null; owner.current.expectedAuth = false; controller.current?.abort(); clearSensitive();
      publish(interrupted);
      dialog.current?.close();
    };
    const resume = () => { if (!owner.current.busy) void refresh(); };
    // Returning from a password manager or authenticator must not unmount a
    // partly typed factor. Verify and Create still re-read progress first.
    const typing = () => !!factorInput.current?.value;
    const focus = () => { if (!typing()) resume(); };
    const visibility = () => { if (document.visibilityState === "visible") focus(); };
    window.addEventListener("pagehide", hide); window.addEventListener("pageshow", resume); window.addEventListener("focus", focus); document.addEventListener("visibilitychange", visibility);
    return () => {
      owner.current.live = false; owner.current.epoch += 1; owner.current.busy = false; controller.current?.abort(); clearSensitive();
      window.removeEventListener("pagehide", hide); window.removeEventListener("pageshow", resume); window.removeEventListener("focus", focus); document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  useEffect(() => {
    setMethods(null);
    if (owner.current.recheck) { owner.current.recheck = false; void refresh(); }
  }, [userId, sessionId]);
  useEffect(() => { if (displayed.phase === "review" && displayed.review?.phase === "intent") void loadMethods(); }, [displayed.phase, displayed.review?.intentId, displayed.review?.phase, userId, sessionId]);
  useEffect(() => {
    const review = displayed.review;
    if (displayed.phase !== "review" || review?.phase !== "verified" || !review.proofExpiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      if (flowRef.current.review !== review) return;
      const remaining = Date.parse(review.proofExpiresAt!) - Date.now();
      if (remaining <= 0) { clearSensitive(); publish({ ...flowRef.current, phase: "blocked", accepted: false, message: "Verification expired. Start again." }); }
      else timer = setTimeout(check, Math.min(remaining, 2_147_483_647));
    };
    check();
    return () => clearTimeout(timer);
  }, [displayed.phase, displayed.review]);
  useEffect(() => {
    if (displayed.phase !== "revealing" || !secret.current || !dialog.current) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (secretInput.current) secretInput.current.value = secret.current;
    dialog.current.showModal();
  }, [displayed.phase]);
  async function verify(kind: "password" | "google" | "totp" | "backup", value: string) {
    const current = flowRef.current, review = current.review;
    if (!current.accepted || current.phase !== "review" || !review) return;
    if (kind === "password" && (!session.data?.user.email || !methods?.accounts.some(row => row.providerId === "credential"))) return;
    if (kind === "google" && (!methods?.google || !methods.accounts.some(row => row.providerId === "google" && row.id === value))) return;
    if ((kind === "totp" || kind === "backup") ? review.phase !== "mfa" : review.phase !== "intent") return;
    const op = begin("auth"); if (!op) return;
    owner.current.expectedAuth = true; setMethods(null); if (factorInput.current) factorInput.current.value = "";
    publish({ ...current, phase: "authenticating", message: "" });
    try {
      const fresh = await actions.review(op.signal);
      if (!op.valid() || !sameTokenReview(review, fresh) || fresh.phase !== review.phase) { if (op.valid()) acceptReview(fresh); return; }
      const result = kind === "password" ? await actions.password(session.data!.user.email, value, op.signal)
        : kind === "google" ? await actions.google(value, op.signal) : kind === "totp" ? await actions.totp(value, op.signal) : await actions.backup(value, op.signal);
      value = "";
      if (!op.valid()) return;
      if (result.kind === "googleNavigation") { publish({ ...flowRef.current, phase: "external" }); navigateTokenGoogle(result.url); return; }
      const progress = await actions.review(op.signal);
      if (op.valid()) { acceptReview(progress); void session.refetch(); }
    } catch (error) {
      value = "";
      if (!op.valid()) return;
      const message = tokenActionError(error);
      const invalidFactor = error instanceof ApiError && ["INVALID_EMAIL_OR_PASSWORD", "INVALID_PASSWORD", "INVALID_TWO_FACTOR_CODE", "INVALID_TOTP", "INVALID_BACKUP_CODE"].includes(error.code ?? "");
      if (error instanceof ApiError && [401, 402, 403].includes(error.status) && !invalidFactor) { clearSensitive(); publish({ ...flowRef.current, phase: "blocked", accepted: false, message }); return; }
      try { const progress = await actions.review(op.signal); if (op.valid() && acceptReview(progress)) publish({ ...flowRef.current, message }); }
      catch { if (op.valid()) publish({ ...flowRef.current, phase: "blocked", accepted: false, message }); }
    } finally { value = ""; op.finish(); }
  }
  async function create() {
    const current = flowRef.current, review = current.review;
    if (current.phase !== "review" || !current.accepted || review?.phase !== "verified" || !review.proofExpiresAt || Date.parse(review.proofExpiresAt) <= Date.now() || !userId || !sessionId) return;
    const op = begin("create"); if (!op) return;
    publish({ ...current, phase: "creating", message: "" }); let dispatched = false;
    try {
      const fresh = await actions.review(op.signal);
      if (!op.valid()) return;
      if (!sameTokenReview(review, fresh) || fresh.phase !== "verified" || !fresh.proofExpiresAt || Date.parse(fresh.proofExpiresAt) <= Date.now()) { acceptReview(fresh); return; }
      dispatched = true; owner.current.dispatched = "create";
      const result = await actions.create({ intentId: review.intentId, name: review.name, scopes: review.scopes, expiresAt: review.expiresAt }, op.signal);
      if (!op.valid()) { result.token = ""; return; }
      if (result.metadata.organizationId !== review.organizationId || result.metadata.name !== review.name || result.metadata.expiresAt !== review.expiresAt
        || result.metadata.scopes.length !== review.scopes.length || [...result.metadata.scopes].sort().some((scope, index) => scope !== [...review.scopes].sort()[index])) {
        result.token = ""; throw new ApiError("Creation couldn't be confirmed", null, 0);
      }
      secret.current = result.token; result.token = ""; setCopied("");
      publish({ ...current, phase: "revealing", accepted: false, message: "Token created" });
    } catch (error) {
      const unknown = dispatched && !(error instanceof ApiError && error.status >= 400 && error.status < 500);
      if (op.valid()) publish({ ...current, phase: unknown ? "createUnknown" : "blocked", accepted: false, message: unknown ? CREATE_UNKNOWN : tokenActionError(error) });
    } finally { op.finish(); }
  }
  async function cancel() {
    const current = flowRef.current, review = current.review;
    if (!review || ["revealing", "createUnknown", "cancelUnknown", "done"].includes(current.phase)) return;
    const op = begin("cancel"); if (!op) return;
    clearSensitive(); publish({ ...current, phase: "canceling", accepted: false, message: "" });
    owner.current.dispatched = "cancel";
    try { await actions.cancel({ intentId: review.intentId }, op.signal); if (op.valid()) publish({ ...current, phase: "done", accepted: false, message: "Token request canceled." }); }
    catch { if (op.valid()) publish({ ...current, phase: "cancelUnknown", accepted: false, message: CANCEL_UNKNOWN }); }
    finally { op.finish(); }
  }
  function dismissSecret() {
    clearSensitive(); setCopied(""); dialog.current?.close(); publish({ ...flowRef.current, phase: "done", accepted: false, message: "Token created. Its secret is no longer available here." });
    // The Create button unmounts before the reveal, so fall back to the page heading.
    if (opener.current?.isConnected && opener.current !== document.body) opener.current.focus(); else heading.current?.focus();
  }
  async function copy() {
    const host = dialog.current, text = secret.current, epoch = ++copyEpoch.current, person = owner.current.userId;
    if (!host || !text || flowRef.current.phase !== "revealing") return;
    const current = () => owner.current.live && copyEpoch.current === epoch && owner.current.userId === person && flowRef.current.phase === "revealing" && host === dialog.current && host.open && host.isConnected;
    const success = await copyToClipboard(text, { isCurrent: current, fallbackHost: host });
    if (current()) setCopied(success ? "Copied" : "Copy failed. Select the token and copy it manually, or try again.");
  }
  const busy = ["checking", "authenticating", "creating", "canceling", "external"].includes(displayed.phase);
  return { flow: displayed, busy, methods, methodsError,
    passwordAvailable: !!methods?.accounts.some(row => row.providerId === "credential"),
    googleAccounts: methods?.google ? methods.accounts.filter(row => row.providerId === "google") : [], factorInput, secretInput, bindFactorInput, heading, bindSecretInput, dialog, copied,
    accept: () => { if (flowRef.current.phase === "review") publish({ ...flowRef.current, accepted: true }); },
    refresh, loadMethods, verify, create, cancel, copy, dismissSecret,
    onDialogClose: () => { if (flowRef.current.phase === "revealing") dismissSecret(); },
    canCreate: displayed.phase === "review" && displayed.accepted && displayed.review?.phase === "verified" && !!displayed.review.proofExpiresAt && Date.parse(displayed.review.proofExpiresAt) > Date.now() && !!userId && !!sessionId };
}
export type ApiTokenIssuanceViewModel = ReturnType<typeof useApiTokenIssuance>;
