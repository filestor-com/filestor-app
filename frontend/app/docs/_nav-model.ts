// The docs sidebar tree and its helpers (docs/design/docs-site-cookbook.md).
// Pure and client-safe: the tree itself is built on the server by `_nav.ts`
// and handed to the sidebar and breadcrumbs as data.

export interface DocsNavNode {
  id: string;
  label: string;
  /** The page's URL; a group without one leads to its first page. */
  path?: string;
  /** One sentence for the docs index cards. */
  blurb?: string;
  /** `4.2.3`, set by `numbered`. */
  number?: string;
  children?: DocsNavNode[];
}

export const docsPage = (path: string, label: string, blurb?: string): DocsNavNode => ({ id: path, label, path, blurb });

export const docsGroup = (id: string, label: string, children: DocsNavNode[], blurb?: string): DocsNavNode => ({ id, label, children, blurb });

/** Numbers nodes and their children: `1`, `2`, `2.1`, `2.1.3`. */
export function numbered(nodes: DocsNavNode[], prefix = ""): DocsNavNode[] {
  return nodes.map((node, index) => {
    const number = prefix ? `${prefix}.${index + 1}` : `${index + 1}`;
    return { ...node, number, children: node.children ? numbered(node.children, number) : undefined };
  });
}

export function docsNavLabel(node: DocsNavNode): string {
  return node.number ? `${node.number}. ${node.label}` : node.label;
}

function findTrail(nodes: DocsNavNode[], path: string): DocsNavNode[] | undefined {
  for (const node of nodes) {
    if (node.path === path) return [node];
    const childTrail = node.children && findTrail(node.children, path);
    if (childTrail) return [node, ...childTrail];
  }
  return undefined;
}

/** The root, then each ancestor of the page, then the page; just the root for `/docs` or an unknown path. */
export function docsBreadcrumbs(tree: DocsNavNode[], path: string): DocsNavNode[] {
  const root = tree[0];
  const trail = findTrail(tree.slice(1), path);
  return path === root.path || !trail ? [root] : [root, ...trail];
}

/** Where a node leads: its page, or its first page for a group without one. */
export function docsNavTarget(node: DocsNavNode): string {
  return node.path ?? docsNavTarget(node.children![0]);
}

/** Every page in the tree, depth first. */
export function docsPages(nodes: DocsNavNode[]): DocsNavNode[] {
  return nodes.flatMap((node) => [...(node.path ? [node] : []), ...docsPages(node.children ?? [])]);
}
