import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { SUPPORT_CATEGORIES, type SupportStatus } from "@filestor/shared/contracts";
import styles from "./support.module.css";

export const categories = { ...SUPPORT_CATEGORIES, general: "General", technical: "Technical" };
export const tones = {
  open: { bg: "#dbeafe", fg: "#1d4ed8" },
  "in-progress": { bg: "#fef3c7", fg: "#b45309" },
  resolved: { bg: "#d1fae5", fg: "#065f46" },
  closed: { bg: "#f3f4f6", fg: "#6b7280" },
};

export function relativeDate(value: string) {
  const elapsed = Date.now() - Date.parse(value);
  if (elapsed < 60_000) return "just now";
  if (elapsed < 3600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86400_000) return `${Math.floor(elapsed / 3600_000)}h ago`;
  if (elapsed < 7 * 86400_000) return `${Math.floor(elapsed / 86400_000)}d ago`;
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function dateTime(value: string) {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

export function Badge({ status, children, wide }: { status: SupportStatus; children: ReactNode; wide?: boolean }) {
  const colors = tones[status];
  return <span className={`inline-flex shrink-0 items-center rounded-full py-0.5 text-xs font-medium ${wide ? "px-2.5" : "px-2"}`}
    style={{ background: colors.bg, color: colors.fg }}>{children}</span>;
}

export function Heading({ icon: Icon, title, subtitle, children }: {
  icon: LucideIcon; title: string; subtitle: string; children?: ReactNode;
}) {
  return (
    <div className="mb-8 flex flex-wrap items-center gap-4">
      <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-[var(--action)] text-white">
        <Icon size={20} aria-hidden />
      </div>
      <div className="min-w-36 flex-1">
        <h1 className="font-title text-xl font-medium">{title}</h1>
        <p className="text-sm text-[var(--muted)]">{subtitle}</p>
      </div>
      {children}
    </div>
  );
}

export function ErrorBox({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div role="alert" className="mb-5 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
      {message}
      {retry && <button type="button" className="ml-2 underline" onClick={retry}>Retry</button>}
    </div>
  );
}

export function Meta({ label, children }: { label: string; children: ReactNode }) {
  return <div><span className={styles.label}>{label}</span>{children}</div>;
}
