// The note page's reading styles in the Markdown pipeline (docs/design/
// ui-refresh.md § 5.3, Body): one remark plugin, run by the preview in
// reading mode, that marks
//
// - **task items** — each GFM task item gets `data-done` from the parser's
//   own `checked`, so the styles never depend on where its checkbox lands
//   (directly in the `<li>`, or in the `<p>` of a loose item); and
// - **callouts** — a blockquote whose first line is `[!kind]`, optionally
//   with a fold mark and a title (the GitHub and Obsidian syntax), becomes a
//   `role="note"` panel led by its title:
//
//     > [!warning] Before you **migrate**
//     > Back up the vault first.
//
// Both read the note's **source** where the decoded text would mislead: the
// marker must be literally at the start of the quote's first line (an
// escaped `\[!warning]` stays a quote), and the title ends where that line
// does, even inside formatting that runs on. Kinds come from fixed maps
// (`Map`s, so no inherited name such as `constructor` is ever a kind), and
// the class and attribute come from the mapped kind alone, never from the
// note's text. No extra dependency: the mdast is walked by hand, as in
// remark-wikilinks.

interface Position {
  start: { offset?: number };
  end: { offset?: number };
}

interface MdastNode {
  type: string;
  value?: string;
  checked?: boolean | null;
  children?: MdastNode[];
  position?: Position;
  data?: { hName?: string; hProperties?: Record<string, unknown> } & Record<string, unknown>;
}

/** The callout kinds styled, each with the label it shows when the callout
 *  names no title of its own. */
export const CALLOUT_KINDS: ReadonlyMap<string, string> = Object.freeze(new Map([
  ["note", "Note"],
  ["tip", "Tip"],
  ["important", "Important"],
  ["warning", "Warning"],
  ["caution", "Caution"],
]));
export type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

/** Other names for them (GitHub alerts and Obsidian's built-in callouts). */
const CALLOUT_ALIASES: ReadonlyMap<string, CalloutKind> = Object.freeze(new Map<string, CalloutKind>([
  ["info", "note"], ["abstract", "note"], ["summary", "note"], ["tldr", "note"], ["todo", "note"],
  ["quote", "note"], ["cite", "note"], ["example", "note"],
  ["hint", "tip"], ["success", "tip"], ["check", "tip"], ["done", "tip"],
  ["question", "important"], ["help", "important"], ["faq", "important"],
  ["attention", "warning"],
  ["danger", "caution"], ["error", "caution"], ["bug", "caution"], ["failure", "caution"], ["fail", "caution"],
  ["missing", "caution"],
]));

/** The styled kind for a marker's identifier: a kind or alias, else note
 *  (Obsidian's custom identifiers, such as `custom-question-type`, too). */
export function calloutKind(identifier: string): CalloutKind {
  const lower = identifier.toLowerCase();
  if (CALLOUT_KINDS.has(lower)) return lower as CalloutKind;
  return CALLOUT_ALIASES.get(lower) ?? "note";
}

/** `[!identifier]` and an optional fold mark, at the very start of the
 *  quote's first source line. Identifiers are letters, digits, `-` and `_`,
 *  starting with a letter (Obsidian's custom kinds are hyphenated). */
const MARKER = /^\[!([A-Za-z][\w-]*)\][+-]?[ \t]*/;

const offsetOf = (node: MdastNode, edge: "start" | "end") => node.position?.[edge].offset;

/**
 * Where a leaf inline node with a value (inline code, inline math) that
 * spans `boundary` splits: its content in the source up to the boundary —
 * after its opening delimiter run (`` ` ``, `$`) — is how much of its value
 * the first line holds, the line break itself having become one space or
 * newline in the value. -1 when the value does not start with it.
 */
function leafSplit(node: MdastNode, source: string, boundary: number): number {
  const start = offsetOf(node, "start");
  const value = node.value;
  if (start === undefined || typeof value !== "string") return -1;
  const delimiter = source[start];
  let contentStart = start;
  while (contentStart < boundary && source[contentStart] === delimiter) contentStart++;
  const firstLine = source.slice(contentStart, boundary);
  if (value.startsWith(firstLine)) return firstLine.length;
  // A code span drops one leading space when it also ends with one.
  if (firstLine.startsWith(" ") && value.startsWith(firstLine.slice(1))) return firstLine.length - 1;
  return -1;
}

/** A leaf with a new value — and the rendered copy of it some plugins keep
 *  (`remark-math` renders inline math from `data.hChildren`). */
function withValue(node: MdastNode, value: string): MdastNode {
  const hChildren = node.data?.hChildren;
  const data = Array.isArray(hChildren) && hChildren.length === 1 && (hChildren[0] as MdastNode).type === "text"
    ? { ...node.data, hChildren: [{ type: "text", value }] }
    : node.data;
  return { ...node, value, data, position: undefined };
}

/**
 * Splits inline nodes at `boundary` (a source offset): those that end by
 * it, those that start after it, and a node that spans it split in two —
 * a text node at its line break, inline code or math at the same place in
 * its value, any other node by splitting its children — so
 * `**Before⏎migrating**` gives `**Before**` and `**migrating**`.
 */
function splitAt(nodes: MdastNode[], boundary: number, source: string): { before: MdastNode[]; after: MdastNode[] } {
  const before: MdastNode[] = [];
  const after: MdastNode[] = [];
  for (const node of nodes) {
    const start = offsetOf(node, "start");
    const end = offsetOf(node, "end");
    // A hard break (`  ⏎`) that ends the first line ends the title; it is
    // neither part of the title nor of the body.
    if (node.type === "break" && start !== undefined && start < boundary && (end === undefined || end > boundary)) continue;
    if (end !== undefined && end <= boundary) before.push(node);
    else if (start !== undefined && start >= boundary) after.push(node);
    else if (node.type === "text" && typeof node.value === "string") {
      const newline = node.value.indexOf("\n");
      if (newline < 0) before.push(node);
      else {
        if (newline > 0) before.push({ ...node, value: node.value.slice(0, newline), position: undefined });
        if (newline + 1 < node.value.length) after.push({ ...node, value: node.value.slice(newline + 1), position: undefined });
      }
    } else if (typeof node.value === "string" && leafSplit(node, source, boundary) >= 0) {
      const at = leafSplit(node, source, boundary);
      const head = node.value.slice(0, at).trimEnd();
      // The line break became one whitespace character in the value.
      const tail = node.value.slice(at).replace(/^\s/, "").trimStart();
      if (head) before.push(withValue(node, head));
      if (tail) after.push(withValue(node, tail));
    } else if (node.children) {
      const split = splitAt(node.children, boundary, source);
      if (split.before.length > 0) before.push({ ...node, children: split.before, position: undefined });
      if (split.after.length > 0) after.push({ ...node, children: split.after, position: undefined });
    } else {
      before.push(node);
    }
  }
  return { before, after };
}

function toCallout(quote: MdastNode, source: string): void {
  const first = quote.children?.[0];
  const start = first ? offsetOf(first, "start") : undefined;
  const end = first ? offsetOf(first, "end") : undefined;
  const lead = first?.children?.[0];
  if (first?.type !== "paragraph" || start === undefined || end === undefined) return;
  if (lead?.type !== "text" || typeof lead.value !== "string") return;
  // The marker as written: an escape (`\[!note]`) or anything before it
  // leaves the quote a quote.
  const lineEnd = source.indexOf("\n", start);
  const firstLine = source.slice(start, lineEnd < 0 || lineEnd > end ? end : lineEnd);
  const marker = MARKER.exec(firstLine);
  if (!marker) return;
  const decoded = MARKER.exec(lead.value);
  if (!decoded) return;
  const kind = calloutKind(marker[1]);

  // The paragraph without its marker, then split where the first line ends.
  const rest = lead.value.slice(decoded[0].length);
  const inline = [
    ...(rest ? [{ ...lead, value: rest, position: lead.position && { start: { offset: start + marker[0].length }, end: lead.position.end } }] : []),
    ...first.children!.slice(1),
  ];
  const boundary = lineEnd < 0 || lineEnd > end ? end : lineEnd;
  const { before, after } = splitAt(inline, boundary, source);
  const titled = before.some((node) => node.type !== "text" || (node.value ?? "").trim() !== "");
  const title: MdastNode = {
    type: "calloutTitle",
    data: { hName: "p", hProperties: { className: "callout-title" } },
    children: titled ? before : [{ type: "text", value: CALLOUT_KINDS.get(kind)! }],
  };
  const body = after.length > 0 ? [{ ...first, children: after }, ...quote.children!.slice(1)] : quote.children!.slice(1);
  quote.data = {
    ...quote.data,
    hName: "div",
    hProperties: { className: `callout callout-${kind}`, role: "note", "data-callout": kind },
  };
  quote.children = [title, ...body];
}

function walk(node: MdastNode, source: string): void {
  if (node.type === "listItem" && typeof node.checked === "boolean") {
    node.data = { ...node.data, hProperties: { ...node.data?.hProperties, "data-done": String(node.checked) } };
  }
  if (node.type === "blockquote") toCallout(node, source);
  node.children?.forEach((child) => walk(child, source));
}

/** remark plugin: task items say whether they are done; `[!kind]` quotes
 *  become callouts. */
export function remarkReading() {
  return (tree: MdastNode, file: { value?: unknown }) => {
    walk(tree, String(file.value ?? ""));
  };
}
