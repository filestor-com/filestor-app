// Pure path/link helpers for the notes workspace. Kept dependency-free (no
// CodeMirror / React) so both the editor module and the workspace can use them
// and they're cheap to unit-test.

const MD_EXT = /\.(md|markdown)$/i;

/**
 * Split a (possibly nested) note target into intermediate folder segments and
 * a final basename. Trims each segment and drops empties, so `"a//b/ c "`,
 * `"/a/b"`, and `"a/b/"` all yield folders `["a"]`, name `"b"`.
 */
export function splitTargetPath(target: string): { folders: string[]; name: string } {
  const segments = target.split("/").map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return { folders: [], name: "" };
  return { folders: segments.slice(0, -1), name: segments[segments.length - 1] };
}

/** Append a markdown extension unless the name already has one. */
export function ensureMarkdownExt(name: string): string {
  return MD_EXT.test(name) ? name : `${name}.md`;
}

/** New note accepts nested paths, unlike Explorer's single-name prompt. */
export function noteNameError(value: string): string | null {
  const { folders, name } = splitTargetPath(value);
  if (!name) return "Enter a note name.";
  if ([...folders, name].some(part => part === "." || part === ".." || part.includes("\\"))) {
    return "Use / between folders and a note name. Avoid backslashes, . and .. segments.";
  }
  return null;
}

export function noteDestination(value: string): string {
  if (noteNameError(value)) return "";
  const { folders, name } = splitTargetPath(value);
  return [...folders, ensureMarkdownExt(name)].join("/");
}

export function noteDestinationHint(parent: string, value: string): string {
  const destination = noteDestination(value);
  return destination ? `Creates ${parent.replace(/\/$/, "")}/${destination}` : "Use / for nested folders, for example a/b.";
}

/**
 * Build the inner text of a `[[wikilink]]` for an autocomplete insertion: the
 * resolvable extensionless rel-path, plus a `|alias` only when the display
 * title differs from the path's basename AND is safe to embed in link syntax
 * (titles containing `[`, `]`, or a newline would corrupt the `[[…]]` and are
 * dropped back to the bare path).
 */
export function buildWikiLinkInsert(relPath: string, title: string | null | undefined): string {
  const target = relPath.replace(MD_EXT, "");
  const base = target.slice(target.lastIndexOf("/") + 1);
  const aliasSafe = Boolean(title) && title !== base && !/[[\]\n]/.test(title!);
  return aliasSafe ? `${target}|${title}` : target;
}
