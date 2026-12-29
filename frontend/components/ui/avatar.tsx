"use client";

const ACCENT_PALETTE = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#ec4899", // pink
  "#f97316", // orange
  "#10b981", // emerald
  "#06b6d4", // cyan
  "#eab308", // yellow
];

function colorForSeed(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  return ACCENT_PALETTE[Math.abs(hash) % ACCENT_PALETTE.length];
}

export function Avatar({
  name,
  size = 32,
  className = "",
  style,
  variant = "stable",
}: {
  name?: string | null;
  size?: number;
  className?: string;
  style?: React.CSSProperties;
  /**
   * "stable" → color derived from the name (each person gets a consistent hue).
   * "accent" → always the brand accent color (used for the current user).
   */
  variant?: "stable" | "accent";
}) {
  const seed = (name ?? "").trim();
  const initial = seed.charAt(0).toUpperCase() || "?";
  const background = variant === "accent" ? "var(--color-accent)" : colorForSeed(seed || "?");

  return (
    <div
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${className}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(11, Math.round(size * 0.42)),
        background,
        ...style,
      }}
    >
      {initial}
    </div>
  );
}
