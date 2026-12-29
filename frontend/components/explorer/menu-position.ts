"use client";

export function menuPosition(x: number, y: number, width = 220, height = 360): { x: number; y: number } {
  if (typeof window === "undefined") return { x, y };
  const margin = 8;
  return {
    x: Math.max(margin, Math.min(x, window.innerWidth - width - margin)),
    y: Math.max(margin, Math.min(y, window.innerHeight - height - margin)),
  };
}
