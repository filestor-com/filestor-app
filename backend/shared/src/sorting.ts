import type { FileEntry, SortField, SortOrder } from "./contracts";

function compareText(left: string, right: string): number {
  const normalizedLeft = left.toLocaleLowerCase();
  const normalizedRight = right.toLocaleLowerCase();
  return normalizedLeft === normalizedRight ? 0 : normalizedLeft < normalizedRight ? -1 : 1;
}

function typeKey(entry: FileEntry): string {
  if (entry.type === "directory") return "";
  const dot = entry.name.lastIndexOf(".");
  return dot > 0 ? entry.name.slice(dot + 1) : entry.mimeType ?? "";
}

export function compareFileEntries(left: FileEntry, right: FileEntry, sort: SortField): number {
  let result = 0;
  if (sort === "size") result = left.size - right.size;
  else if (sort === "modified") result = left.modifiedAt - right.modifiedAt;
  else if (sort === "type") result = compareText(typeKey(left), typeKey(right));
  else result = compareText(left.name, right.name);
  if (result) return result;
  if (left.type !== right.type) return left.type === "directory" ? -1 : 1;
  return compareText(left.name, right.name);
}

export function sortFileEntries(
  entries: readonly FileEntry[],
  options: { sort: SortField; order: SortOrder },
): FileEntry[] {
  const direction = options.order === "asc" ? 1 : -1;
  return [...entries].sort((left, right) => {
    const leftDirectory = left.type === "directory";
    const rightDirectory = right.type === "directory";
    if (leftDirectory !== rightDirectory) {
      return leftDirectory ? -1 : 1;
    }
    return direction * compareFileEntries(left, right, options.sort);
  });
}
