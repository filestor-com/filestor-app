// A tiny remark (mdast) transformer that turns [[wikilinks]] and #tags inside
// text nodes into custom nodes rendered as <a class="wikilink"> / <span
// class="tag"> via mdast-util-to-hast's data.hName mechanism. No extra deps:
// we only touch `text` nodes (mdast keeps code/inlineCode as separate leaf
// nodes), so code spans are never rewritten, and we walk the tree by hand
// instead of pulling unist-util-visit.

import { TAG_PATTERN, WIKILINK_PATTERN } from "./grammar";

interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
  data?: Record<string, unknown>;
}

const WIKILINK_RE = new RegExp(WIKILINK_PATTERN, "g");
const TAG_RE = new RegExp(TAG_PATTERN, "g");

function text(value: string): MdastNode {
  return { type: "text", value };
}

function wikiNode(target: string, heading: string | null, alias: string | null): MdastNode {
  return {
    type: "wikiLink",
    data: {
      hName: "a",
      hProperties: {
        className: "wikilink",
        href: "#",
        "data-target": target,
        "data-heading": heading ?? "",
      },
    },
    children: [text(alias ?? target)],
  };
}

function tagNode(tag: string): MdastNode {
  return {
    type: "tagRef",
    data: {
      hName: "span",
      hProperties: { className: "tag", "data-tag": tag },
    },
    children: [text(`#${tag}`)],
  };
}

function splitTags(value: string): MdastNode[] {
  const out: MdastNode[] = [];
  let last = 0;
  for (const m of value.matchAll(TAG_RE)) {
    const hashAt = (m.index ?? 0) + m[1].length;
    if (hashAt > last) out.push(text(value.slice(last, hashAt)));
    out.push(tagNode(m[2]));
    last = hashAt + 1 + m[2].length;
  }
  if (out.length === 0) return [text(value)];
  if (last < value.length) out.push(text(value.slice(last)));
  return out;
}

function splitTextNode(value: string): MdastNode[] {
  const out: MdastNode[] = [];
  let last = 0;
  for (const m of value.matchAll(WIKILINK_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(...splitTags(value.slice(last, start)));
    out.push(wikiNode(m[1].trim(), m[2] ? m[2].trim() : null, m[3] ? m[3].trim() : null));
    last = start + m[0].length;
  }
  if (last < value.length) out.push(...splitTags(value.slice(last)));
  return out.length ? out : [text(value)];
}

// Node types whose text children must NOT be rewritten into wikilinks: doing
// so would nest an <a> (wikilink) inside an existing <a> (markdown link),
// producing invalid HTML. e.g. `[see [[Note]]](http://x)`.
const SKIP_CHILDREN = new Set(["link", "linkReference"]);

function walk(node: MdastNode): void {
  if (!Array.isArray(node.children)) return;
  if (SKIP_CHILDREN.has(node.type)) return;
  const next: MdastNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      next.push(...splitTextNode(child.value));
    } else {
      walk(child);
      next.push(child);
    }
  }
  node.children = next;
}

export function remarkWikilinks() {
  return (tree: MdastNode) => {
    walk(tree);
  };
}
