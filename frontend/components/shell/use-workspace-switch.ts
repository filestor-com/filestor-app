"use client";

import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { useAppSession } from "@/lib/auth-client";
import { useOrgActions, useRefreshWorkspaceOrganizations } from "@/lib/hooks";
import { identityEpoch, identityTicket } from "@/lib/identity-epoch";
import { HOME_PATH } from "@/lib/landing";
import { noteSaverScope } from "@/lib/notes/saver-registry";
import { canCreateOrganizations, effectiveWorkspaceRole } from "@/lib/permissions";
import {
  beginWorkspaceDrain,
  subscribeWorkspaceWork,
  workspaceWorkSnapshot,
  type WorkspaceDrain,
  type WorkspaceWorkSnapshot,
} from "@/lib/workspace-drain";

/**
 * The one switch-and-create command (docs/design/ui-refresh.md § 4.2,
 * Workspace switcher; Appendix A, Workspace switch; amended in PR 16b),
 * shared by Settings → Organization and the sidebar's switcher (PR 16c).
 *
 * A switch drains first — every file mutation, upload and attachment
 * workflow under way (lib/workspace-drain.ts), then every note save
 * (`NoteSaverScope.flushAll`) — while the shell's switch dialog keeps the
 * page modal-inert, so nothing is edited meanwhile. A note that could not be
 * saved cancels the switch with its draft kept. Only then does it call
 * Better Auth's `setActive` and reload into the landing page (caches are not
 * workspace-scoped). A failed `setActive` resumes editing here with Retry.
 * Creating keeps the new organization's id, so Retry after a failed switch
 * resumes at the switch rather than creating again.
 *
 * Its state is module-wide, so one switch runs at a time across the app, and
 * a Settings page that unmounts or remounts mid-switch finds it as it was.
 * The state belongs to the identity it started under: once another user or
 * workspace signs in, it reads as idle and the switch stops.
 */

export type WorkspaceSwitchPhase = "idle" | "creating" | "saving" | "switching" | "reloading" | "failed";

export type WorkspaceSwitchFailure =
  | { readonly kind: "create"; readonly message: string }
  | { readonly kind: "save"; readonly message: string; readonly unsaved: readonly string[] }
  | { readonly kind: "switch"; readonly message: string };

export interface WorkspaceSwitchTarget {
  /** Null while an organization is being created. */
  readonly id: string | null;
  readonly name: string | null;
}

interface SwitchState {
  readonly epoch: number;
  /** Advances with every command; a step of an earlier run stops. */
  readonly run: number;
  readonly phase: WorkspaceSwitchPhase;
  readonly target: WorkspaceSwitchTarget | null;
  readonly failure: WorkspaceSwitchFailure | null;
  /** An organization created for this switch, which Retry switches to. */
  readonly created: { readonly id: string; readonly name: string } | null;
}

const IDLE: Omit<SwitchState, "epoch" | "run"> = { phase: "idle", target: null, failure: null, created: null };

let state: SwitchState = { epoch: identityEpoch(), run: 0, ...IDLE };
let activeDrain: WorkspaceDrain | null = null;
const listeners = new Set<() => void>();

function update(next: Partial<SwitchState>) {
  state = { ...state, ...next };
  for (const listener of [...listeners]) listener();
}

let idleForEpoch: SwitchState | null = null;

/** The state for the signed-in identity; another identity's reads as idle.
 *  Pure, so it can be a `useSyncExternalStore` snapshot. */
function currentState(): SwitchState {
  const epoch = identityEpoch();
  if (state.epoch === epoch) return state;
  if (idleForEpoch?.epoch !== epoch) idleForEpoch = { epoch, run: state.run, ...IDLE };
  return idleForEpoch;
}

/** Once another user or workspace has signed in: drop the previous
 *  identity's switch and reopen the drain gate, so the new identity's writes
 *  are never refused (Appendix A, Identity). */
function reconcileIdentity(): void {
  if (state.epoch === identityEpoch()) return;
  activeDrain?.release();
  activeDrain = null;
  update({ ...currentState(), run: state.run + 1 });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function startRun(next: Partial<SwitchState>): number {
  reconcileIdentity();
  const run = state.run + 1;
  update({ ...next, run });
  return run;
}

function fileName(path: string): string {
  const name = path.split("/").filter(Boolean).pop() ?? path;
  return name.replace(/\.(md|markdown)$/i, "");
}

function saveFailureMessage(unsaved: readonly string[]): string {
  const names = unsaved.map((path) => `“${fileName(path)}”`);
  const which = names.length === 1 ? `${names[0]} has` : `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} have`;
  return `${which} changes that couldn't be saved, so the workspace was not switched. Your changes are still open here; save or copy them, then try again.`;
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function slugifyOrganizationName(name: string): string {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || `org-${crypto.randomUUID().slice(0, 8)}`;
}

export interface WorkspaceSwitchDeps {
  setActive(organizationId: string): Promise<unknown>;
  create(body: { name: string; slug: string }): Promise<{ id: string }>;
  refreshOrganizations(): unknown;
  /** Leaves for the landing page with a full load. */
  reload(): void;
}

/** Drain, flush the notes, switch and reload, for run `run`. */
async function drainAndSwitch(deps: WorkspaceSwitchDeps, organizationId: string, run: number): Promise<void> {
  const ticket = identityTicket();
  const scope = noteSaverScope();
  const live = () => ticket.current() && state.run === run;
  let drain: WorkspaceDrain;
  try {
    drain = beginWorkspaceDrain();
  } catch {
    // Unreachable through this command (one run at a time), but never
    // switch under someone else's drain.
    update({ phase: "failed", failure: { kind: "switch", message: "Another workspace switch is under way." } });
    return;
  }
  activeDrain = drain;
  const stop = () => {
    drain.release();
    if (activeDrain === drain) activeDrain = null;
  };
  update({ phase: "saving", failure: null });
  try {
    await drain.settled();
    if (!live()) return stop();
    const unsaved = await scope.flushAll();
    if (!live()) return stop();
    if (unsaved.length > 0) {
      stop();
      update({ phase: "failed", failure: { kind: "save", message: saveFailureMessage(unsaved), unsaved } });
      return;
    }
    update({ phase: "switching" });
    await deps.setActive(organizationId);
    // Nothing can stop the switch once Better Auth has made it; only another
    // identity signing in meanwhile leaves the page to the shell's reset.
    if (!ticket.current()) return stop();
    update({ phase: "reloading" });
    deps.reload();
  } catch (error) {
    stop();
    if (!live()) return;
    update({
      phase: "failed",
      failure: { kind: "switch", message: `Couldn't switch workspace: ${errorMessage(error, "the request failed")}. You're still in this workspace.` },
    });
  }
}

function busy(phase: WorkspaceSwitchPhase): boolean {
  return phase === "creating" || phase === "saving" || phase === "switching" || phase === "reloading";
}

async function switchTo(deps: WorkspaceSwitchDeps, organizationId: string, name: string | null): Promise<void> {
  if (busy(currentState().phase)) return;
  const run = startRun({ phase: "saving", target: { id: organizationId, name }, failure: null, created: null });
  await drainAndSwitch(deps, organizationId, run);
}

async function createAndSwitch(deps: WorkspaceSwitchDeps, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed || busy(currentState().phase)) return;
  const ticket = identityTicket();
  const run = startRun({ phase: "creating", target: { id: null, name: trimmed }, failure: null, created: null });
  let organization: { id: string };
  try {
    organization = await deps.create({ name: trimmed, slug: slugifyOrganizationName(trimmed) });
  } catch (error) {
    if (!ticket.current() || state.run !== run) return;
    update({ phase: "failed", failure: { kind: "create", message: `Couldn't create “${trimmed}”: ${errorMessage(error, "the request failed")}.` } });
    return;
  } finally {
    // The list may have changed even when the create answered an error.
    void deps.refreshOrganizations();
  }
  if (!ticket.current() || state.run !== run) return;
  update({ created: { id: organization.id, name: trimmed }, target: { id: organization.id, name: trimmed } });
  await drainAndSwitch(deps, organization.id, run);
}

async function retry(deps: WorkspaceSwitchDeps): Promise<void> {
  const current = currentState();
  if (current.phase !== "failed") return;
  if (current.failure?.kind === "create") {
    await createAndSwitch(deps, current.target?.name ?? "");
    return;
  }
  // A created organization is switched to, never created again.
  const id = current.created?.id ?? current.target?.id;
  if (!id) return;
  const run = startRun({ phase: "saving", failure: null });
  await drainAndSwitch(deps, id, run);
}

/** Stops a switch still saving (editing resumes here), or dismisses a
 *  failure. Does nothing once Better Auth is switching. */
function stay(): void {
  const current = currentState();
  if (current.phase !== "saving" && current.phase !== "failed") return;
  activeDrain?.release();
  activeDrain = null;
  startRun({ ...IDLE });
}

export interface WorkspaceSwitchModel {
  readonly phase: WorkspaceSwitchPhase;
  readonly busy: boolean;
  readonly target: WorkspaceSwitchTarget | null;
  readonly failure: WorkspaceSwitchFailure | null;
  /** Work the switch is waiting for, while it saves. */
  readonly pending: WorkspaceWorkSnapshot;
  /** Whether the signed-in role may create organizations (least privilege
   *  until the live workspace role resolves). */
  readonly canCreate: boolean;
  switchTo(organizationId: string, name?: string | null): Promise<void>;
  create(name: string): Promise<void>;
  retry(): Promise<void>;
  /** "Stay in this workspace" while saving; "Close" after a failure. */
  stay(): void;
  /** Cancels the uploads the switch is waiting for (they fail; the switch
   *  goes on once nothing else is pending). */
  cancelUploads(): void;
}

/** The switch command for the signed-in identity. */
export function useWorkspaceSwitch(): WorkspaceSwitchModel {
  const orgActions = useOrgActions();
  const refreshOrganizations = useRefreshWorkspaceOrganizations();
  const appSession = useAppSession();
  const canCreate = canCreateOrganizations(effectiveWorkspaceRole(appSession));
  const current = useSyncExternalStore(subscribe, currentState, currentState);
  const pending = useSyncExternalStore(subscribeWorkspaceWork, workspaceWorkSnapshot, workspaceWorkSnapshot);
  // The shell renders this for every identity: after a change of user or
  // workspace, the previous identity's switch goes and the gate reopens.
  useEffect(() => { reconcileIdentity(); });

  const deps = useMemo<WorkspaceSwitchDeps>(() => ({
    setActive: (organizationId) => orgActions.setActive(organizationId),
    create: (body) => orgActions.create(body),
    refreshOrganizations,
    reload: () => { window.location.href = HOME_PATH; },
  }), [orgActions, refreshOrganizations]);

  const create = useCallback(async (name: string) => {
    if (!canCreate) return;
    await createAndSwitch(deps, name);
  }, [canCreate, deps]);

  return {
    phase: current.phase,
    busy: busy(current.phase),
    target: current.target,
    failure: current.failure,
    pending,
    canCreate,
    switchTo: useCallback((organizationId: string, name: string | null = null) => switchTo(deps, organizationId, name), [deps]),
    create,
    retry: useCallback(() => retry(deps), [deps]),
    stay,
    cancelUploads: () => activeDrain?.cancelUploads(),
  };
}

/** Test-only: forget any switch. */
export function __resetWorkspaceSwitch(): void {
  activeDrain?.release();
  activeDrain = null;
  idleForEpoch = null;
  state = { epoch: identityEpoch(), run: state.run + 1, ...IDLE };
  for (const listener of [...listeners]) listener();
}
