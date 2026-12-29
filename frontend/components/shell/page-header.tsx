import type { ReactNode } from "react";
import { cx } from "@/components/ui/styles";
import { PageBreadcrumb, type PageCrumbs } from "./page-breadcrumb";

export interface PageHeaderProps {
  /** The page title, the page's one `<h1>` (Geist). After an in-app
   *  navigation the shell moves focus to it (§ 6). */
  title: ReactNode;
  /** Ancestors before the page heading. An empty trail shows only the current item. */
  crumbs?: PageCrumbs;
  /** The top-right actions: Share, the ⋯ menu, a way back. */
  actions?: ReactNode;
  /** The page's icon, beside the current breadcrumb or above a standalone title. */
  icon?: ReactNode;
  /** The meta line under the title ("provider · access · count"). */
  meta?: ReactNode;
  /** The view switch and toolbar row under the meta line. */
  toolbar?: ReactNode;
  /**
   * The title's heading level: 1 (default), the page's `<h1>`; 2 for a page
   * shown inside a view that has its own `<h1>` (a note in the Journal),
   * which takes the `text-h2` size in the UI sans (the title style is for H1
   * page titles only).
   */
  titleLevel?: 1 | 2;
  className?: string;
}

/**
 * The header every shell page shares (docs/design/ui-refresh.md § 4.3):
 *
 * ```
 * Breadcrumb / path / [icon] Page title            [Share] [⋯]
 * meta line · provider · access · count
 * [view switch]          [filter] [sort] [search here] [New] [Primary]
 * ```
 *
 * Every slot but the title is optional; pages adopt it as they are redone.
 */
export function PageHeader({ title, crumbs, actions, icon, meta, toolbar, titleLevel = 1, className }: PageHeaderProps) {
  return (
    <header className={cx("flex min-w-0 flex-col gap-2", className)}>
      {(crumbs || actions) && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          {crumbs ? (
            <nav aria-label="Breadcrumb" className="min-w-0 flex-1 basis-48 text-h2 leading-tight text-text-secondary">
              <PageBreadcrumb crumbs={crumbs} title={title} icon={icon} titleLevel={titleLevel} />
            </nav>
          ) : (
            <span className="flex-1" />
          )}
          {/* Never wider than the row, so its own controls wrap instead of
              overflowing a narrow page. */}
          {actions && <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">{actions}</div>}
        </div>
      )}
      {!crumbs && icon && (
        <div className="text-text-secondary" aria-hidden="true">
          {icon}
        </div>
      )}
      {!crumbs && (titleLevel === 1 ? (
        <h1 className="min-w-0 break-words font-title text-title font-medium leading-tight tracking-tight text-text-primary">
          {title}
        </h1>
      ) : (
        // The title style is for H1 page titles only (§ 3.3).
        <h2 className="min-w-0 break-words text-h2 font-medium leading-tight text-text-primary">{title}</h2>
      ))}
      {meta && <div className="min-w-0 text-body text-text-secondary">{meta}</div>}
      {toolbar && <div className="flex min-w-0 flex-wrap items-center gap-2 pt-2">{toolbar}</div>}
    </header>
  );
}
