import type { ReactNode } from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cx, focusRing } from "@/components/ui/styles";

export const FOLDER_HEADER_CLASSES = "shrink-0 border-b border-border-subtle bg-bg-titlebar px-6 pb-3 pt-5 max-md:px-4 max-md:pt-4";

/** Only ancestors go here. The current item is the separate heading. */
export type PageCrumbs = readonly { name: string; href: string }[];

/** The current item doubles as the heading targeted by shell navigation. */
export function PageBreadcrumb({ crumbs, title, icon, titleLevel }: {
  crumbs: PageCrumbs;
  title: ReactNode;
  icon?: ReactNode;
  titleLevel: 1 | 2;
}) {
  return (
    <ol className="flex min-w-0 flex-wrap items-center gap-0.5">
      {crumbs.map((crumb) => (
        <li key={crumb.href} className="flex min-w-0 items-center">
          <Link
            href={crumb.href}
            prefetch={false}
            className={cx(
              "inline-flex min-w-0 items-center rounded px-1.5 py-0.5 hover:bg-bg-hover hover:text-text-primary max-md:min-h-11",
              focusRing,
            )}
          >
            <span className="truncate">{crumb.name}</span>
          </Link>
          <ChevronRight size={16} aria-hidden="true" className="mx-0.5 shrink-0 text-text-muted" />
        </li>
      ))}
      <li aria-current="page" className="flex min-w-0 items-center gap-2">
        {icon && <span aria-hidden="true" className="shrink-0 text-text-secondary">{icon}</span>}
        {titleLevel === 1 ? (
          <h1 className="min-w-0 break-words font-title font-medium tracking-tight text-text-primary [overflow-wrap:anywhere]">{title}</h1>
        ) : (
          <h2 className="min-w-0 break-words font-medium tracking-tight text-text-primary [overflow-wrap:anywhere]">{title}</h2>
        )}
      </li>
    </ol>
  );
}
