"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { docsBreadcrumbs, docsNavLabel, docsNavTarget, type DocsNavNode } from "@/app/docs/_nav-model";

const ancestorIds = (tree: DocsNavNode[], path: string) =>
  docsBreadcrumbs(tree, path).filter((node) => node.children).map((node) => node.id);

/** The numbered sidebar tree. The groups holding the current page start open;
 *  moving to another page opens its groups without closing the others. */
export function DocsNav({ tree }: { tree: DocsNavNode[] }) {
  const pathname = usePathname() ?? "/docs";
  const [open, setOpen] = useState(() => new Set(ancestorIds(tree, pathname)));
  const [shownPath, setShownPath] = useState(pathname);
  if (shownPath !== pathname) {
    setShownPath(pathname);
    setOpen(new Set([...open, ...ancestorIds(tree, pathname)]));
  }
  const toggle = (id: string) => setOpen((previous) => {
    const next = new Set(previous);
    if (!next.delete(id)) next.add(id);
    return next;
  });

  return (
    <nav aria-label="Docs" className="rounded-xl border border-border-subtle bg-bg-primary p-3">
      {tree.map((node) => (
        <DocsNavItem key={node.id} node={node} depth={0} pathname={pathname} open={open} toggle={toggle} />
      ))}
    </nav>
  );
}

function DocsNavItem({ node, depth, pathname, open, toggle }: {
  node: DocsNavNode;
  depth: number;
  pathname: string;
  open: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  const expanded = open.has(node.id);
  const active = node.path === pathname;
  const className = `flex w-full items-center justify-between gap-2 rounded-lg py-2 pr-3 text-left text-sm transition-colors hover:bg-bg-hover ${
    active ? "font-semibold text-accent" : "font-medium text-text-secondary hover:text-text-primary"
  }`;
  const style = { paddingLeft: `${12 + depth * 12}px` };
  return (
    <div className={depth === 0 && node.children ? "mt-2 border-t border-border-subtle pt-2" : ""}>
      {node.children ? (
        <button type="button" className={className} style={style} aria-expanded={expanded} onClick={() => toggle(node.id)}>
          <span>{docsNavLabel(node)}</span>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
            className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}>
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>
      ) : (
        <Link href={node.path!} className={className} style={style} aria-current={active ? "page" : undefined}>
          {docsNavLabel(node)}
        </Link>
      )}
      {node.children && expanded && (
        <div className="space-y-0.5">
          {node.children.map((child) => (
            <DocsNavItem key={child.id} node={child} depth={depth + 1} pathname={pathname} open={open} toggle={toggle} />
          ))}
        </div>
      )}
    </div>
  );
}

/** On child pages the trail starts at Docs. Each group links to its first page. */
export function DocsBreadcrumbs({ tree }: { tree: DocsNavNode[] }) {
  const pathname = usePathname() ?? "/docs";
  if (pathname === tree[0].path) return null;
  const trail = docsBreadcrumbs(tree, pathname);
  return (
    <nav aria-label="Breadcrumb" className="mb-6 text-h2 leading-tight text-text-muted [overflow-wrap:anywhere]">
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {trail.map((node, index) => (
          <li key={node.id} className="flex min-w-0 items-baseline gap-2">
            {index > 0 && <span aria-hidden="true">›</span>}
            {index === trail.length - 1 ? (
              <span aria-current="page" className="break-words">{docsNavLabel(node)}</span>
            ) : (
              <Link href={docsNavTarget(node)} className="break-words text-accent underline underline-offset-2">
                {docsNavLabel(node)}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
