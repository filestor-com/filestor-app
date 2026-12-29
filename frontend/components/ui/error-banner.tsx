"use client";

import type { ReactNode } from "react";
import { CircleAlert, Info, X } from "lucide-react";
import { IconButton } from "./icon-button";
import { cx } from "./styles";

/**
 * A non-modal message in the page flow; replaces `window.alert`
 * (docs/design/ui-refresh.md § 3.5). An error is `role="alert"`, announced
 * at once; `tone="info"` is a polite `role="status"`. It never takes focus,
 * and Dismiss removes it without moving the user's place. The text uses
 * `text-primary` (the icon and border carry the tone), so it keeps its
 * contrast in every theme.
 */
export function ErrorBanner({
  children,
  onDismiss,
  tone = "error",
  className,
}: {
  children: ReactNode;
  onDismiss?: () => void;
  tone?: "error" | "info";
  className?: string;
}) {
  const Icon = tone === "error" ? CircleAlert : Info;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cx(
        "flex items-start gap-2 rounded-[var(--radius-input)] border px-3 py-2 text-sm text-text-primary",
        tone === "error" ? "border-danger bg-danger/10" : "border-accent bg-accent-soft",
        className,
      )}
    >
      <Icon size={16} aria-hidden className={cx("mt-0.5 shrink-0", tone === "error" ? "text-danger" : "text-accent")} />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
      {onDismiss && (
        <IconButton
          aria-label="Dismiss"
          icon={<X size={14} />}
          size="sm"
          tooltip={false}
          onClick={onDismiss}
          className="-my-1.5 -mr-1.5"
        />
      )}
    </div>
  );
}
