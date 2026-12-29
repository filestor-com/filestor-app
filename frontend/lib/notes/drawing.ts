// Pure parse/serialize for a lightweight drawing stored as a Markdown note.
// The editable payload lives in a fenced `filestor-drawing` JSON block while
// frontmatter carries `kind: drawing`, matching the typed-note pattern used by
// boards and calendars.

import { splitFrontmatter } from "./frontmatter";

export interface DrawingPoint {
  /** Normalized canvas coordinate, 0..1. */
  x: number;
  /** Normalized canvas coordinate, 0..1. */
  y: number;
}

export interface DrawingStroke {
  color: string;
  /** Stroke width in CSS pixels. */
  width: number;
  points: DrawingPoint[];
}

export interface DrawingDoc {
  /** Inner YAML of the frontmatter block (no `---` fences); "" when absent. */
  frontmatter: string;
  strokes: DrawingStroke[];
}

const DRAWING_BLOCK_RE = /```filestor-drawing[ \t]*\n([\s\S]*?)\n```/i;

function cleanStroke(value: unknown): DrawingStroke | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as { color?: unknown; width?: unknown; points?: unknown };
  const color = typeof raw.color === "string" && /^#[0-9a-f]{6}$/i.test(raw.color) ? raw.color : "#111827";
  const width = typeof raw.width === "number" && Number.isFinite(raw.width)
    ? Math.min(48, Math.max(1, raw.width))
    : 4;
  if (!Array.isArray(raw.points)) return null;
  const points = raw.points
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const point = p as { x?: unknown; y?: unknown };
      if (typeof point.x !== "number" || typeof point.y !== "number") return null;
      if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null;
      return {
        x: Math.min(1, Math.max(0, point.x)),
        y: Math.min(1, Math.max(0, point.y)),
      };
    })
    .filter((p): p is DrawingPoint => Boolean(p));
  return points.length > 0 ? { color, width, points } : null;
}

export function parseDrawing(text: string): DrawingDoc {
  const { frontmatter, body } = splitFrontmatter(text);
  const match = DRAWING_BLOCK_RE.exec(body);
  if (!match) return { frontmatter, strokes: [] };
  try {
    const parsed = JSON.parse(match[1]) as { strokes?: unknown };
    const strokes = Array.isArray(parsed.strokes)
      ? parsed.strokes.map(cleanStroke).filter((s): s is DrawingStroke => Boolean(s))
      : [];
    return { frontmatter, strokes };
  } catch {
    return { frontmatter, strokes: [] };
  }
}

export function serializeDrawing(doc: DrawingDoc): string {
  const parts: string[] = [];
  const fm = doc.frontmatter.replace(/\n+$/, "");
  if (fm) parts.push(`---\n${fm}\n---\n`);
  const payload = JSON.stringify({ version: 1, strokes: doc.strokes }, null, 2);
  parts.push(`\`\`\`filestor-drawing\n${payload}\n\`\`\``);
  return `${parts.join("\n").replace(/\n+$/, "")}\n`;
}

/** True iff the note's frontmatter marks it as a drawing (`kind: drawing`). */
export function isDrawingNote(text: string): boolean {
  const { frontmatter } = splitFrontmatter(text);
  if (!frontmatter) return false;
  return /^\s*kind\s*:\s*drawing\s*$/im.test(frontmatter);
}

/** A starter drawing: just the `kind: drawing` marker and an empty stroke list. */
export function emptyDrawing(title?: string): string {
  const fmLines = ["kind: drawing"];
  const clean = title?.trim();
  if (clean && !/[\n"]/.test(clean)) fmLines.push(`title: ${clean}`);
  return serializeDrawing({ frontmatter: fmLines.join("\n"), strokes: [] });
}
