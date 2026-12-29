// Pure helpers for the force-directed graph view. The d3-force simulation and
// canvas/RAF loop live in graph-view.tsx; the math here is unit-tested.
import type { NoteGraph } from "./graph";

export interface SimNode {
  id: string;
  title: string;
  degree: number;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export interface SimLink {
  source: string | SimNode;
  target: string | SimNode;
}

export function toGraphData(graph: NoteGraph): { nodes: SimNode[]; links: SimLink[] } {
  const degree = new Map<string, number>();
  for (const e of graph.edges) {
    degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }
  const nodes: SimNode[] = graph.nodes.map((n) => ({
    id: n.path,
    title: n.title,
    degree: degree.get(n.path) ?? 0,
  }));
  const links: SimLink[] = graph.edges.map((e) => ({ source: e.source, target: e.target }));
  return { nodes, links };
}

export function nodeRadius(degree: number): number {
  return 4 + Math.min(10, Math.sqrt(degree) * 2);
}

/** Topmost node whose circle (plus a small hit margin) covers (x, y), in
 *  simulation coordinates. */
export function hitTest(nodes: SimNode[], x: number, y: number): SimNode | null {
  let best: SimNode | null = null;
  let bestDist = Infinity;
  for (const n of nodes) {
    if (n.x == null || n.y == null) continue;
    const dx = n.x - x;
    const dy = n.y - y;
    const dist = dx * dx + dy * dy;
    const r = nodeRadius(n.degree) + 4;
    if (dist <= r * r && dist < bestDist) {
      best = n;
      bestDist = dist;
    }
  }
  return best;
}
