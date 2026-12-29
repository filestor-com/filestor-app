/** Split a leading YAML frontmatter block from a typed note while preserving
 * the inner YAML verbatim. Board, calendar, and drawing serializers all use
 * the same canonical envelope. */
export function splitFrontmatter(text: string): { frontmatter: string; body: string } {
  const normalized = text.replace(/\r\n/g, "\n").replace(/^﻿/, "");
  if (!normalized.startsWith("---\n")) return { frontmatter: "", body: normalized };
  const end = normalized.indexOf("\n---", 3);
  if (end === -1) return { frontmatter: "", body: normalized };

  const frontmatter = normalized.slice(4, end);
  const closingFenceAndBody = normalized.slice(end + 1);
  const newline = closingFenceAndBody.indexOf("\n");
  const body = newline === -1 ? "" : closingFenceAndBody.slice(newline + 1);
  return { frontmatter, body };
}
