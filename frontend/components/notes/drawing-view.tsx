"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, Pencil, Trash2, Undo2 } from "lucide-react";
import type { StorageRoot } from "@/lib/api";
import {
  type DrawingDoc,
  type DrawingPoint,
  type DrawingStroke,
  parseDrawing,
  serializeDrawing,
} from "@/lib/notes/drawing";
import { noteSaveStatus } from "@/lib/notes/note-header";
import { triggerBlobDownload } from "@/lib/download";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { IconButton } from "@/components/ui/icon-button";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";
import { cx, focusRing } from "@/components/ui/styles";
import { useNoteDocument } from "./use-note-document";
import { NoteKindHeader } from "./note-kind-header";

const SAVE_DELAY_MS = 700;
const COLORS = ["#111827", "#dc2626", "#d97706", "#16a34a", "#2563eb", "#7c3aed"];

type Tool = "pen" | "eraser";

const TOOLS: ReadonlyArray<SegmentedOption<Tool>> = [
  { value: "pen", label: "Draw", icon: <Pencil size={16} />, iconOnly: true },
  { value: "eraser", label: "Erase", icon: <Eraser size={16} />, iconOnly: true },
];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

function distancePx(a: DrawingPoint, b: DrawingPoint, rect: DOMRect): number {
  const dx = (a.x - b.x) * rect.width;
  const dy = (a.y - b.y) * rect.height;
  return Math.hypot(dx, dy);
}

/**
 * Freehand drawing editor for a single drawing note. The drawing is stored as
 * JSON inside a markdown file under `Drawings/`, so it remains portable while
 * still opening as a canvas in the Notes workspace. The page header names it,
 * with its save state and, for editors, the drawing tools
 * (docs/design/ui-refresh.md § 5.4); `useNoteDocument` owns its load and
 * debounced save.
 */
export function DrawingView({
  path,
  title,
  vault,
  canEdit,
  roleResolved,
  sidePanel = null,
  onChanged,
}: {
  path: string;
  /** The note's title, the page's `<h1>`. */
  title: string;
  /** The vault the drawing is in, for the breadcrumb. */
  vault: Pick<StorageRoot, "id" | "name" | "path"> | null;
  /** Whether the drawing may be written now (role, and access not lost). */
  canEdit: boolean;
  /** Whether the live workspace role is known (`useAppSession().roleResolved`). */
  roleResolved: boolean;
  /** The note tabs' side-panel toggle, for the header. */
  sidePanel?: { open: boolean; onToggle: () => void } | null;
  onChanged: () => void;
}) {
  const { doc, getDoc, loadState, update, saveState, saveError, isDirty, unsavedText } = useNoteDocument<DrawingDoc>({
    path,
    canEdit,
    onChanged,
    saveDelayMs: SAVE_DELAY_MS,
    parse: parseDrawing,
    serialize: serializeDrawing,
  });
  const saveStatus = noteSaveStatus({ canEdit, roleResolved, isDirty, saveState, saveError });
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(4);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const activeStrokeRef = useRef<number | null>(null);

  // A stroke in progress belongs to the drawing it started on.
  useEffect(() => {
    activeStrokeRef.current = null;
  }, [path]);
  // Losing the edit right (a downgrade, the role going unresolved, access
  // lost while open) closes an open Clear question: nothing changes on a
  // stale role.
  useEffect(() => {
    if (!canEdit) setConfirmingClear(false);
  }, [canEdit]);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext("2d");
    if (!ctx || rect.width <= 0 || rect.height <= 0) return;
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, rect.width, rect.height);
    for (const stroke of getDoc()?.strokes ?? []) {
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      const [first, ...rest] = stroke.points;
      if (!first) continue;
      const x = first.x * rect.width;
      const y = first.y * rect.height;
      if (rest.length === 0) {
        ctx.beginPath();
        ctx.arc(x, y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (const point of rest) ctx.lineTo(point.x * rect.width, point.y * rect.height);
      ctx.stroke();
    }
  }, [getDoc]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const frame = frameRef.current;
    if (!canvas || !frame) return;
    const resize = () => {
      const rect = frame.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.round(rect.width * dpr));
      canvas.height = Math.max(1, Math.round(rect.height * dpr));
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      const ctx = canvas.getContext("2d");
      ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
      redraw();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(frame);
    resize();
    return () => observer.disconnect();
  }, [redraw]);

  useEffect(() => {
    redraw();
  }, [doc, redraw]);

  const pointFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): { point: DrawingPoint; rect: DOMRect } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      rect,
      point: {
        x: clamp01((e.clientX - rect.left) / rect.width),
        y: clamp01((e.clientY - rect.top) / rect.height),
      },
    };
  };

  const eraseAt = (point: DrawingPoint, rect: DOMRect) => {
    const current = getDoc();
    if (!current) return;
    const threshold = Math.max(10, width * 2);
    const strokes = current.strokes.filter((stroke) =>
      !stroke.points.some((p) => distancePx(p, point, rect) <= threshold + stroke.width / 2),
    );
    if (strokes.length !== current.strokes.length) update({ ...current, strokes });
  };

  const startPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const current = getDoc();
    if (!canEdit || !current) return;
    const hit = pointFromEvent(e);
    if (!hit) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    if (tool === "eraser") {
      eraseAt(hit.point, hit.rect);
      return;
    }
    const stroke: DrawingStroke = { color, width, points: [hit.point] };
    const next = { ...current, strokes: [...current.strokes, stroke] };
    activeStrokeRef.current = next.strokes.length - 1;
    // Saved when the stroke ends; marked unsaved now.
    update(next, { save: false });
  };

  const movePointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const current = getDoc();
    if (!canEdit || !current) return;
    const hit = pointFromEvent(e);
    if (!hit) return;
    if (tool === "eraser" && e.buttons) {
      eraseAt(hit.point, hit.rect);
      return;
    }
    const idx = activeStrokeRef.current;
    if (idx === null) return;
    const stroke = current.strokes[idx];
    const last = stroke?.points[stroke.points.length - 1];
    if (!stroke || (last && distancePx(last, hit.point, hit.rect) < 1.5)) return;
    const strokes = [...current.strokes];
    strokes[idx] = { ...stroke, points: [...stroke.points, hit.point] };
    update({ ...current, strokes }, { save: false });
  };

  const endPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canEdit) return;
    const current = getDoc();
    if (activeStrokeRef.current !== null && current) update(current);
    activeStrokeRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* pointer capture may already be gone */
    }
  };

  const undo = () => {
    const current = getDoc();
    if (!canEdit || !current || current.strokes.length === 0) return;
    update({ ...current, strokes: current.strokes.slice(0, -1) });
  };

  const clear = () => {
    const current = getDoc();
    if (!canEdit || !current || current.strokes.length === 0) return;
    setConfirmingClear(true);
  };

  const confirmClear = () => {
    setConfirmingClear(false);
    // Re-read: strokes may have changed (or edit rights gone) while asking.
    const current = getDoc();
    if (!canEdit || !current || current.strokes.length === 0) return;
    update({ ...current, strokes: [] });
  };

  const hasStrokes = Boolean(doc?.strokes.length);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg-primary">
      <NoteKindHeader
        kind="drawing"
        title={title}
        path={path}
        vault={vault}
        saveStatus={saveStatus}
        unsaved={
          unsavedText !== null
            ? {
                mode: "download",
                onTake: () =>
                  triggerBlobDownload(
                    new Blob([unsavedText], { type: "text/markdown" }),
                    path.slice(path.lastIndexOf("/") + 1) || "drawing.md",
                  ),
              }
            : null
        }
        sidePanel={sidePanel}
        // The tools draw, so only an editor has them, and only on a drawing
        // that loaded: a viewer's (or a role not yet known), or any on a
        // failed or pending read, would do nothing.
        toolbar={
          canEdit && loadState === "ready" ? (
            <div role="toolbar" aria-label="Drawing tools" className="flex flex-wrap items-center gap-2">
              <SegmentedControl<Tool> aria-label="Tool" value={tool} onChange={setTool} options={TOOLS} />
              <div role="group" aria-label="Color" className="flex items-center gap-1 border-l border-border-subtle pl-2">
                {COLORS.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    aria-label={`Color ${swatch}`}
                    title={`Color ${swatch}`}
                    aria-pressed={color === swatch}
                    onClick={() => {
                      setColor(swatch);
                      setTool("pen");
                    }}
                    className={cx(
                      "h-6 w-6 rounded-full border-2 max-md:h-11 max-md:w-11",
                      color === swatch ? "border-text-primary" : "border-border",
                      focusRing,
                    )}
                    style={{ backgroundColor: swatch }}
                  />
                ))}
              </div>
              <label className="flex items-center gap-2 border-l border-border-subtle pl-2 text-meta text-text-secondary">
                <span>Stroke</span>
                <input
                  aria-label="Stroke width"
                  type="range"
                  min={1}
                  max={18}
                  value={width}
                  onChange={(e) => setWidth(Number(e.target.value))}
                  className={cx("w-28 accent-accent", focusRing)}
                />
              </label>
              <div className="flex items-center gap-1 border-l border-border-subtle pl-2">
                <IconButton aria-label="Undo" icon={<Undo2 size={16} />} onClick={undo} disabled={!hasStrokes} />
                <IconButton aria-label="Clear drawing" icon={<Trash2 size={16} />} onClick={clear} disabled={!hasStrokes} />
              </div>
            </div>
          ) : undefined
        }
      />

      <div ref={frameRef} className="relative min-h-0 flex-1 overflow-hidden bg-white">
        <canvas
          ref={canvasRef}
          className={`block h-full w-full touch-none ${canEdit ? "cursor-crosshair" : "cursor-default"}`}
          onPointerDown={startPointer}
          onPointerMove={movePointer}
          onPointerUp={endPointer}
          onPointerCancel={endPointer}
        />
        {loadState !== "ready" && (
          <div className="absolute inset-0 flex items-center justify-center bg-bg-primary p-6 text-center">
            {loadState === "error" ? (
              <p role="alert" className="text-body text-danger">Couldn&apos;t load this drawing.</p>
            ) : (
              <p className="text-body text-text-muted">Loading…</p>
            )}
          </div>
        )}
      </div>
      <ConfirmDialog
        open={confirmingClear && canEdit}
        title="Clear drawing"
        message="Clear this drawing? Every stroke is removed."
        confirmLabel="Clear"
        danger
        onConfirm={confirmClear}
        onCancel={() => setConfirmingClear(false)}
      />
    </div>
  );
}
