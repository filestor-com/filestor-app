/** Selection is local to a directory. Range selection follows the displayed order. */
export interface ExplorerSelection {
  selectedPaths: string[];
  selectionAnchor: string | null;
}

export function toggleEntry(state: ExplorerSelection, path: string, multi: boolean): ExplorerSelection {
  if (!multi) return { selectedPaths: [path], selectionAnchor: path };
  if (state.selectedPaths.includes(path)) {
    return { selectedPaths: state.selectedPaths.filter((item) => item !== path), selectionAnchor: state.selectionAnchor };
  }
  return { selectedPaths: [...state.selectedPaths, path], selectionAnchor: path };
}

export function entryRange(state: ExplorerSelection, path: string, paths: string[]): ExplorerSelection {
  const from = state.selectionAnchor ? paths.indexOf(state.selectionAnchor) : -1;
  const to = paths.indexOf(path);
  if (from < 0 || to < 0) return toggleEntry(state, path, false);
  return {
    selectedPaths: paths.slice(Math.min(from, to), Math.max(from, to) + 1),
    selectionAnchor: state.selectionAnchor,
  };
}
