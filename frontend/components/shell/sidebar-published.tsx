"use client";

import { useId } from "react";
import Link from "next/link";
import { Globe } from "lucide-react";
import { cx, focusRing } from "@/components/ui/styles";
import { usePublishedSection } from "./use-published-section";

/**
 * The sidebar's PUBLISHED section (docs/design/ui-refresh.md § 4.2): each of
 * the user's live pages, linking to its note in Notes. Nothing renders
 * until there is a live page to list.
 */
export function SidebarPublished({ onNavigate }: { onNavigate?: () => void }) {
  const section = usePublishedSection();
  const headingId = useId();
  if (!section.visible) return null;
  return (
    <section aria-labelledby={headingId} className="mt-4">
      <h2 id={headingId} className="px-2 pb-1 text-meta font-semibold uppercase tracking-wide text-text-muted">
        Published
      </h2>
      <ul className="flex flex-col gap-px">
        {section.items.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              prefetch={false}
              title={item.url ?? undefined}
              onClick={onNavigate}
              className={cx(
                "flex w-full min-w-0 items-center gap-1.5 rounded-[var(--radius-button)] px-2 py-1 text-left text-control text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary",
                "max-md:min-h-11",
                focusRing,
              )}
            >
              <Globe size={14} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{item.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
