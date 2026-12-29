"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useBoardActions } from "@/lib/hooks";
import { ApiError } from "@/lib/api-error";
import { boardErrorMessage } from "@/lib/board/errors";
import { admitUploads, imageReference, type UploadRefusal } from "@/lib/board/upload-queue";

/** Busy-server waits before Retry is offered: 3 retries within 30 s. */
const BUSY_RETRIES = 3;
const BUSY_WINDOW_MS = 30_000;
/** Resends of an unanswered upload with its key before "Check again". */
const RESEND_DELAYS_MS = [1_000, 2_000, 4_000];
/** An admitted image still pending is checked through the status read for
 *  up to A1's producer deadline, then offered as Check again. */
const PENDING_WINDOW_MS = 60_000;
const PENDING_CHECK_SECONDS = 5;

export type UploadState = "queued" | "waiting" | "uploading" | "checking" | "ready" | "failed" | "unknown";

export interface UploadItem {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  readonly state: UploadState;
  readonly error: string | null;
}

export interface BoardAssetsModel {
  /** Whether this board accepts uploads now (`capabilities.uploads`). */
  readonly enabled: boolean;
  readonly items: readonly UploadItem[];
  /** Files not queued, and why, from the last selection. */
  readonly refused: ReadonlyArray<{ name: string; reason: UploadRefusal }>;
  add(files: readonly File[]): void;
  /** A failed image: a new attempt (new key). Unknown: the same key again. */
  retry(id: string): void;
  remove(id: string): void;
  /** True while any image isn't ready: Post waits for them. */
  readonly busy: boolean;
  /** The content address of an image of this issue. */
  assetUrl(assetId: string): string;
}

interface Entry {
  id: string;
  file: File | null;
  name: string;
  size: number;
  key: string;
  state: UploadState;
  error: string | null;
  busyRetries: number;
  firstBusyAt: number | null;
  resends: number;
  /** The admitted asset, once a same-key replay named it as pending: it is
   *  then checked through the status read, never uploaded again. */
  assetId: string | null;
  pendingSince: number | null;
}

/** Bun can lose the multipart type of a suffixless image. Use only the
 * browser-supplied type of an admitted file. The queue label and Markdown
 * alt text continue to use the original name. */
function imageUploadName(name: string, type: string): string {
  const dot = name.lastIndexOf(".");
  if (dot >= 0 && dot < name.length - 1) return name;
  const base = name.endsWith(".") ? name : name + ".";
  switch (type) {
    case "image/png": return base + "png";
    case "image/jpeg": return base + "jpg";
    case "image/webp": return base + "webp";
    default: return name;
  }
}

async function sha256Hex(file: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * The image upload queue for one editor (docs/design/board-native-ui.md
 * § Image upload workflow (A1); docs/design/board-assets.md): FIFO, one
 * upload at a time, each image with its own idempotency key. A busy server
 * (429) keeps the image queued and honours Retry-After, three times within
 * 30 seconds; an unanswered request is resent with the same key, never a
 * new one. A ready image's reference is handed to `onReady`, which inserts
 * it without overwriting the draft. Everything pending is cancelled on
 * issue change or unmount, and late answers are ignored.
 */
export function useBoardAssets(boardId: string, issueId: string, enabled: boolean, onReady: (reference: string) => void): BoardAssetsModel {
  const boards = useBoardActions();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [refused, setRefused] = useState<Array<{ name: string; reason: UploadRefusal }>>([]);
  const latest = useRef({ onReady });
  latest.current = { onReady };
  const active = useRef<{ id: string; controller: AbortController } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generation = useRef(0);

  const patch = useCallback((id: string, change: Partial<Entry>) => {
    setEntries((current) => current.map((entry) => (entry.id === id ? { ...entry, ...change } : entry)));
  }, []);

  // Cancel everything on issue change, permission loss (uploads no longer
  // allowed, or the issue no longer editable) or unmount; ignore late answers.
  useEffect(() => {
    if (!enabled) return;
    const gen = ++generation.current;
    return () => {
      if (generation.current === gen) generation.current += 1;
      active.current?.controller.abort();
      active.current = null;
      if (timer.current) clearTimeout(timer.current);
      setEntries([]);
    };
  }, [boardId, issueId, enabled]);

  const run = useCallback(async (entry: Entry) => {
    const gen = generation.current;
    const controller = new AbortController();
    active.current = { id: entry.id, controller };
    patch(entry.id, { state: entry.resends > 0 || entry.assetId ? "checking" : "uploading", error: null });
    const finish = () => { if (active.current?.id === entry.id) active.current = null; };
    const ready = (assetId: string) => {
      // The input is no longer needed once the image is stored.
      patch(entry.id, { state: "ready", file: null });
      latest.current.onReady(imageReference(entry.name, assetId));
    };
    // Pending: check again after a while, within the producer deadline.
    const stillPending = (assetId: string, afterSeconds: number) => {
      const now = Date.now();
      const since = entry.pendingSince ?? now;
      if (now - since >= PENDING_WINDOW_MS) {
        patch(entry.id, { state: "unknown", assetId, pendingSince: since, error: "We couldn't confirm whether this image was uploaded." });
        return;
      }
      patch(entry.id, { state: "checking", assetId, pendingSince: since });
      timer.current = setTimeout(() => patch(entry.id, { state: "queued" }), afterSeconds * 1_000);
    };
    try {
      if (entry.assetId) {
        const status = await boards.assetStatus(boardId, issueId, entry.assetId, controller.signal);
        if (gen !== generation.current) return;
        finish();
        if (status.state === "ready") ready(status.id);
        else if (status.state === "failed") patch(entry.id, { state: "failed", error: "This image couldn't be processed." });
        else stillPending(status.id, PENDING_CHECK_SECONDS);
        return;
      }
      const file = entry.file!;
      const digest = await sha256Hex(file);
      // Cancelled or removed while hashing: send nothing.
      if (gen !== generation.current || controller.signal.aborted) return;
      const name = imageUploadName(entry.name, file.type);
      const asset = await boards.uploadAsset(boardId, issueId, file, name, digest, entry.key, controller.signal);
      if (gen !== generation.current) return;
      finish();
      ready(asset.id);
    } catch (error) {
      if (gen !== generation.current || controller.signal.aborted) return;
      finish();
      if (error instanceof ApiError && error.code === "BOARD_IMAGE_BUSY") {
        // Nothing was admitted: wait as asked, a bounded number of times.
        const now = Date.now();
        const first = entry.firstBusyAt ?? now;
        if (entry.busyRetries < BUSY_RETRIES && now - first < BUSY_WINDOW_MS) {
          patch(entry.id, { state: "waiting", busyRetries: entry.busyRetries + 1, firstBusyAt: first });
          timer.current = setTimeout(() => patch(entry.id, { state: "queued" }), (error.retryAfterSeconds ?? 2) * 1_000);
        } else {
          patch(entry.id, { state: "failed", error: "The image server is busy. Try again in a moment." });
        }
        return;
      }
      if (error instanceof ApiError && error.code === "BOARD_ASSET_PENDING") {
        // An earlier attempt with this key is still being processed: follow
        // it through the status read rather than uploading again.
        const named = (error.conflict as { assetId?: unknown } | null)?.assetId;
        if (typeof named === "string") { stillPending(named, error.retryAfterSeconds ?? PENDING_CHECK_SECONDS); return; }
        patch(entry.id, { state: "unknown", error: "We couldn't confirm whether this image was uploaded." });
        return;
      }
      const definite = error instanceof ApiError && (error.status < 500 || error.code !== null);
      if (!definite && entry.assetId) {
        // An unanswered status read: the asset is still known; keep checking.
        stillPending(entry.assetId, PENDING_CHECK_SECONDS);
        return;
      }
      if (definite) {
        patch(entry.id, { state: "failed", error: boardErrorMessage(error, "This image couldn't be uploaded.") });
        return;
      }
      // No definite answer: resend with the same key, then ask.
      if (entry.resends < RESEND_DELAYS_MS.length) {
        patch(entry.id, { state: "checking", resends: entry.resends + 1 });
        timer.current = setTimeout(() => patch(entry.id, { state: "queued" }), RESEND_DELAYS_MS[entry.resends]);
      } else {
        patch(entry.id, { state: "unknown", error: "We couldn't confirm whether this image was uploaded." });
      }
    }
  }, [boardId, boards, issueId, patch]);

  // One upload at a time, in order.
  useEffect(() => {
    // `run` claims `active` synchronously, before its first await.
    if (!enabled || active.current) return;
    // FIFO: an image waiting on a busy server or being rechecked holds the
    // queue; the next one never jumps ahead of it.
    if (entries.some((entry) => entry.state === "waiting" || entry.state === "checking")) return;
    const next = entries.find((entry) => entry.state === "queued");
    if (next) void run(next);
  }, [enabled, entries, run]);

  const add = useCallback((files: readonly File[]) => {
    const retained = entries
      .filter((entry) => entry.file && (entry.state !== "ready"))
      .map((entry) => ({ size: entry.size, active: active.current?.id === entry.id }));
    const { admitted, refused: rejected } = admitUploads(files, retained);
    setRefused(rejected.map(({ file, reason }) => ({ name: file.name, reason })));
    if (admitted.length === 0) return;
    setEntries((current) => [...current, ...admitted.map((file) => ({
      id: crypto.randomUUID(), file, name: file.name || "image", size: file.size, key: crypto.randomUUID(),
      state: "queued" as const, error: null, busyRetries: 0, firstBusyAt: null, resends: 0, assetId: null, pendingSince: null,
    }))]);
  }, [entries]);

  return {
    enabled,
    items: entries.map(({ id, name, size, state, error }) => ({ id, name, size, state, error })),
    refused,
    add,
    retry: (id) => setEntries((current) => current.map((entry) => {
      if (entry.id !== id || !entry.file) return entry;
      // Unknown keeps its key and any asset it named (the first attempt may
      // have been applied): Check again; a definite failure starts a new one.
      if (entry.state === "unknown") return { ...entry, state: "queued", error: null, busyRetries: 0, firstBusyAt: null, resends: 0, pendingSince: null };
      return { ...entry, key: crypto.randomUUID(), state: "queued", error: null, busyRetries: 0, firstBusyAt: null, resends: 0, assetId: null, pendingSince: null };
    })),
    remove: (id) => {
      if (active.current?.id === id) { active.current.controller.abort(); active.current = null; }
      setEntries((current) => current.filter((entry) => entry.id !== id));
    },
    busy: entries.some((entry) => entry.state !== "ready" && entry.state !== "failed" && entry.state !== "unknown"),
    assetUrl: (assetId) => boards.assetContentUrl(boardId, issueId, assetId),
  };
}
