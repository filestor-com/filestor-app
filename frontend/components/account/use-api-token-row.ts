"use client";
import { useEffect, useRef, useState } from "react";
import { useApiTokenActions } from "@/lib/hooks";
import { nextApiTokenMetadataObservation } from "@/lib/api-token-observation";
import { normalizeApiTokenName } from "@/lib/api-token-ui";
import { ApiError } from "@/lib/api-error";
import type { ApiTokenMetadataDto } from "@filestor/shared/api-tokens";

type Mode = "idle" | "rename" | "revoke" | "pending" | "renameUnknown" | "revokeUnknown";
interface RowState { mode: Mode; name: string; message: string; observed: number; revoked: boolean; epoch: number; busy: boolean; }
type ObservedRow = ApiTokenMetadataDto & { observation: number };
const initial = (row: ApiTokenMetadataDto): RowState => ({ mode: "idle", name: row.name, message: "", observed: 0, revoked: false, epoch: 0, busy: false });

/** The card owns controllers for the current owner/session and public ID.
 * Removing a list item removes only its view, never an in-flight operation fact. */
export function useApiTokenRows(rows: readonly ObservedRow[], owner: { userId: string; sessionId: string | null }, refresh: () => void) {
  const actions = useApiTokenActions();
  const [, render] = useState(0);
  const identity = JSON.stringify([owner.userId, owner.sessionId]);
  const current = useRef({ identity, userId: owner.userId, sessionEpoch: 0, live: true, rows: new Map<string, RowState>() });
  if (current.current.userId !== owner.userId) {
    current.current.live = false; current.current.rows.clear();
    current.current = { identity, userId: owner.userId, sessionEpoch: 0, live: true, rows: new Map() };
  } else if (current.current.identity !== identity) {
    current.current.identity = identity; current.current.sessionEpoch += 1;
    // A replacement session cannot cancel a write already dispatched for the
    // same person. Carry only pending/uncertain facts into the new session key.
    for (const [id, state] of current.current.rows) if (!state.busy && !state.mode.endsWith("Unknown")) current.current.rows.delete(id);
  }
  const binding = current.current, sessionEpoch = binding.sessionEpoch;
  const ownerLive = () => current.current === binding && binding.live;
  const live = () => ownerLive() && binding.sessionEpoch === sessionEpoch;
  function publish(id: string, next: RowState) { binding.rows.set(id, next); render(value => value + 1); }
  useEffect(() => {
    binding.live = true;
    return () => { binding.live = false; binding.rows.clear(); };
  }, [binding]);
  useEffect(() => {
    if (!live()) return;
    let changed = false;
    for (const row of rows) {
      const state = binding.rows.get(row.id);
      if (!state?.mode.endsWith("Unknown") || !row.observation || row.observation <= state.observed) continue;
      const confirmed = state.mode === "revokeUnknown" ? !!row.revokedAt : row.name === state.name.trim();
      binding.rows.set(row.id, { ...state, mode: "idle", revoked: state.revoked || !!row.revokedAt,
        message: confirmed ? state.mode === "revokeUnknown" ? "Revocation confirmed by refreshed metadata." : "The refreshed name matches." : "Metadata refreshed. Review this token before a deliberate retry." });
      changed = true;
    }
    if (changed) render(value => value + 1);
  }, [rows, binding, identity]);
  function open(row: ApiTokenMetadataDto, mode: "rename" | "revoke") {
    const state = binding.rows.get(row.id) ?? initial(row);
    if (!live() || state.busy || state.mode.endsWith("Unknown")) return;
    publish(row.id, { ...state, mode, name: row.name, message: "" });
  }
  async function submit(row: ApiTokenMetadataDto, kind: "rename" | "revoke") {
    const state = binding.rows.get(row.id);
    if (!live() || !state || state.busy || state.mode !== kind) return;
    if (kind === "rename" && !normalizeApiTokenName(state.name)) return;
    const pending = { ...state, busy: true, epoch: state.epoch + 1, mode: "pending" as const, message: "" };
    publish(row.id, pending);
    const valid = () => ownerLive() && binding.rows.get(row.id)?.epoch === pending.epoch;
    const unknown = () => publish(row.id, { ...pending, busy: false, mode: `${kind}Unknown`, observed: nextApiTokenMetadataObservation(),
      message: kind === "rename" ? "Rename couldn't be confirmed. Refresh metadata before trying again." : "Revocation couldn't be confirmed. Refresh metadata to check this token before trying again." });
    try {
      if (kind === "rename") {
        const submitted = state.name.trim(), renamed = await actions.rename(row.id, submitted);
        // A same-token row that doesn't carry the submitted name doesn't confirm the rename: take the unknown-outcome path (design §8).
        if (renamed.id !== row.id || renamed.organizationId !== row.organizationId || renamed.memberId !== row.memberId || renamed.name !== submitted) throw new Error();
      } else await actions.revoke(row.id);
      if (!valid()) return;
      // Suppress old-session payloads, but retain the safe outcome uncertainty.
      // New-session reads begun before this settlement cannot release the guard.
      if (!live()) { unknown(); return; }
      publish(row.id, { ...pending, busy: false, mode: "idle", revoked: state.revoked || kind === "revoke",
        message: kind === "rename" ? "Token renamed." : "Revocation completed. New requests using this token are stopped; already authorized work and separate links may continue." });
      refresh();
    } catch (error) {
      if (!valid()) return;
      // A definite validation refusal committed nothing: keep the editor open (design §8 error table).
      if (kind === "rename" && live() && error instanceof ApiError && error.status === 400 && error.code === "API_TOKEN_INVALID_INPUT") {
        publish(row.id, { ...pending, busy: false, mode: "rename", message: "The server refused this name. Change it and try again." });
        return;
      }
      unknown();
    }
  }
  function forRow(row: ApiTokenMetadataDto) {
    const state = binding.rows.get(row.id) ?? initial(row);
    return { ...state, identity, error: normalizeApiTokenName(state.name) ? null : "Enter a valid token name.",
      open: (mode: "rename" | "revoke") => open(row, mode), submit: (kind: "rename" | "revoke") => submit(row, kind),
      changeName: (name: string) => {
        const latest = binding.rows.get(row.id);
        if (live() && latest?.mode === "rename" && !latest.busy) publish(row.id, { ...latest, name });
      },
      close: () => {
        const latest = binding.rows.get(row.id);
        if (live() && latest && !latest.busy && !latest.mode.endsWith("Unknown")) publish(row.id, { ...latest, mode: "idle" });
      },
      refresh, canRevoke: !row.revokedAt && !state.revoked };
  }
  return { forRow };
}
export type ApiTokenRowViewModel = ReturnType<ReturnType<typeof useApiTokenRows>["forRow"]>;
