/** The short label of a storage provider, or null for one with no badge. */
export function providerLabel(provider: string): string | null {
  if (provider === "r2") return "R2";
  if (provider === "s3") return "S3";
  if (provider === "agent") return "Agent";
  return null;
}

/**
 * The storage type beside a storage row's name, in Files, Notes and Board
 * (docs/design/sidebar-navigation-refresh.md, Part B). Renders nothing for a
 * provider with no label.
 */
export function StorageBadge({ provider, className }: { provider: string; className?: string }) {
  const label = providerLabel(provider);
  if (!label) return null;
  return (
    <span className={`${className ? `${className} ` : ""}shrink-0 rounded-sm border border-border-subtle bg-bg-secondary px-1 py-px text-[10px] font-medium uppercase tracking-wide text-text-muted`}>
      {/* Announced as "name, R2" rather than run together. */}
      <span className="sr-only">, </span>
      {label}
    </span>
  );
}
