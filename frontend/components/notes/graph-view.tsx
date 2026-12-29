"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import type { NoteGraph } from "@/lib/notes/graph";
import { hitTest, nodeRadius, toGraphData, type SimLink, type SimNode } from "@/lib/notes/graph-layout";

// Below this node count the graph is small enough that labelling every node —
// including unlinked (degree-0) ones — aids orientation more than it clutters.
// Above it we only label hubs at default zoom to keep a dense vault readable.
const LABEL_ALL_THRESHOLD = 30;

export interface GraphViewProps {
  graph: NoteGraph;
  onOpenPath: (path: string) => void;
  /** Close handler for the modal/overlay presentation. Omit when `embedded`. */
  onClose?: () => void;
  /** Render as a normal flex-filling pane (rail view) rather than an
   *  absolute-positioned overlay with a close button. */
  embedded?: boolean;
}

export function GraphView({ graph, onOpenPath, onClose, embedded }: GraphViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef({ onOpenPath });
  propsRef.current = { onOpenPath };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let cancelled = false;
    let cleanup = () => {};

    void import("d3-force").then((d3) => {
      if (cancelled || !canvasRef.current) return;
      const cvs = canvasRef.current;
      const ctx = cvs.getContext("2d");
      if (!ctx) return;

      const { nodes, links } = toGraphData(graph);
      // A small vault (a fresh one is often a single unlinked note) renders as
      // bare dots otherwise — label them all so the view is never an anonymous
      // dot floating in the void.
      const labelAll = nodes.length <= LABEL_ALL_THRESHOLD;
      let width = cvs.clientWidth;
      let height = cvs.clientHeight;
      const dpr = window.devicePixelRatio || 1;
      const resize = () => {
        width = cvs.clientWidth;
        height = cvs.clientHeight;
        cvs.width = width * dpr;
        cvs.height = height * dpr;
      };
      resize();

      // Camera (sim coords are centered on 0,0 by forceCenter).
      let scale = 1;
      let offsetX = width / 2;
      let offsetY = height / 2;

      const sim = d3
        .forceSimulation<SimNode>(nodes)
        .force("link", d3.forceLink<SimNode, SimLink>(links).id((d) => d.id).distance(60))
        .force("charge", d3.forceManyBody<SimNode>().strength(-160))
        .force("center", d3.forceCenter(0, 0))
        .force("collide", d3.forceCollide<SimNode>().radius((d) => nodeRadius(d.degree) + 4));

      const draw = () => {
        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, height);
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);

        ctx.strokeStyle = "rgba(128,128,128,0.35)";
        ctx.lineWidth = 1 / scale;
        for (const l of links) {
          const s = l.source as SimNode;
          const t = l.target as SimNode;
          if (s.x == null || t.x == null) continue;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y!);
          ctx.lineTo(t.x, t.y!);
          ctx.stroke();
        }

        const accent = getComputedStyle(cvs).getPropertyValue("--accent").trim() || "#6366f1";
        for (const n of nodes) {
          if (n.x == null || n.y == null) continue;
          const r = nodeRadius(n.degree);
          ctx.beginPath();
          ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
          ctx.fillStyle = accent;
          ctx.fill();
          if (scale > 0.6 && (labelAll || n.degree > 0 || scale > 1.2)) {
            ctx.fillStyle = getComputedStyle(cvs).color || "#888";
            ctx.font = "11px sans-serif";
            ctx.fillText(n.title, n.x + r + 2, n.y + 3);
          }
        }
        ctx.restore();
      };

      sim.on("tick", draw);

      const toSim = (sx: number, sy: number) => ({
        x: (sx - offsetX) / scale,
        y: (sy - offsetY) / scale,
      });

      let dragNode: SimNode | null = null;
      let panning = false;
      let lastX = 0;
      let lastY = 0;
      let moved = 0;

      const rectPoint = (e: MouseEvent) => {
        const rect = cvs.getBoundingClientRect();
        return { sx: e.clientX - rect.left, sy: e.clientY - rect.top };
      };

      const onDown = (e: MouseEvent) => {
        const { sx, sy } = rectPoint(e);
        const sim2 = toSim(sx, sy);
        const node = hitTest(nodes, sim2.x, sim2.y);
        moved = 0;
        lastX = sx;
        lastY = sy;
        if (node) {
          dragNode = node;
          sim.alphaTarget(0.3).restart();
          node.fx = node.x;
          node.fy = node.y;
        } else {
          panning = true;
        }
      };
      const onMove = (e: MouseEvent) => {
        const { sx, sy } = rectPoint(e);
        moved += Math.abs(sx - lastX) + Math.abs(sy - lastY);
        if (dragNode) {
          const p = toSim(sx, sy);
          dragNode.fx = p.x;
          dragNode.fy = p.y;
        } else if (panning) {
          offsetX += sx - lastX;
          offsetY += sy - lastY;
          draw();
        }
        lastX = sx;
        lastY = sy;
      };
      const onUp = () => {
        if (dragNode) {
          if (moved < 4) propsRef.current.onOpenPath(dragNode.id);
          dragNode.fx = null;
          dragNode.fy = null;
          sim.alphaTarget(0);
          dragNode = null;
        }
        panning = false;
      };
      const onWheel = (e: WheelEvent) => {
        e.preventDefault();
        const { sx, sy } = rectPoint(e);
        const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
        const before = toSim(sx, sy);
        scale = Math.min(4, Math.max(0.15, scale * factor));
        offsetX = sx - before.x * scale;
        offsetY = sy - before.y * scale;
        draw();
      };

      cvs.addEventListener("mousedown", onDown);
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      cvs.addEventListener("wheel", onWheel, { passive: false });
      const onResize = () => {
        resize();
        draw();
      };
      window.addEventListener("resize", onResize);

      cleanup = () => {
        sim.stop();
        cvs.removeEventListener("mousedown", onDown);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        cvs.removeEventListener("wheel", onWheel);
        window.removeEventListener("resize", onResize);
      };
    });

    return () => {
      cancelled = true;
      cleanup();
    };
  }, [graph]);

  return (
    <div className={embedded ? "relative h-full w-full bg-bg-primary" : "absolute inset-0 z-20 bg-bg-primary"}>
      {!embedded && (
        <div className="absolute right-3 top-3 z-10">
          <button
            aria-label="Close graph"
            onClick={onClose}
            className="flex items-center gap-1 rounded border border-border bg-bg-titlebar px-2 py-1 text-sm text-text-secondary hover:bg-bg-hover"
          >
            <X size={14} /> Close graph
          </button>
        </div>
      )}
      <canvas ref={canvasRef} className="h-full w-full cursor-grab" />
    </div>
  );
}
