"use client";

import { FilePlus, FolderPlus, PanelRight, Search, Trash2, Upload } from "lucide-react";
import { useExplorerStore } from "@/lib/store";
import { useAppSession } from "@/lib/auth-client";
import { canEditFiles, effectiveWorkspaceRole } from "@/lib/permissions";
import { MenuItem } from "@/components/ui/menu";
import { IconButton } from "@/components/ui/icon-button";
import { DirectoryNewMenu, DirectoryToolbar, FILE_SORT_LABELS, NavigationButtons } from "./directory-controls";
import { useSearchPaletteLauncher } from "@/components/search/search-palette";
import { useShallow } from "zustand/react/shallow";
import { useExplorerNavigation } from "./use-explorer-location";

/** Back and Forward are the browser's own. Up opens the parent folder. */
export function FolderNavigation() {
  const navigation = useExplorerNavigation();
  return <NavigationButtons navigation={navigation} />;
}

/**
 * The Files page toolbar (docs/design/ui-refresh.md § 5.2): the view switch,
 * Sort, Search this folder, New (folder, text file), Upload, Delete selected
 * and Toggle preview. The editing actions show only while the effective
 * workspace role may edit; a viewer's meta line says "View only".
 */
export function Toolbar() {
  const { sortField, setSortField, sortOrder, setSortOrder, togglePreview, previewOpen, selectedCount, setDialog, currentPath } = useExplorerStore(useShallow((state) => ({
    sortField: state.sortField,
    setSortField: state.setSortField,
    sortOrder: state.sortOrder,
    setSortOrder: state.setSortOrder,
    togglePreview: state.togglePreview,
    previewOpen: state.previewOpen,
    selectedCount: state.selectedPaths.length,
    setDialog: state.setDialog,
    currentPath: state.currentPath,
  })));
  const searchPalette = useSearchPaletteLauncher();
  const canEdit = canEditFiles(effectiveWorkspaceRole(useAppSession()));

  return (
    <DirectoryToolbar
      labels={FILE_SORT_LABELS}
      sortField={sortField}
      sortOrder={sortOrder}
      setSortField={setSortField}
      setSortOrder={setSortOrder}
    >
      {searchPalette && currentPath && (
        <IconButton aria-label="Search this folder" onClick={(event) => searchPalette.open(event.currentTarget, { scopeToPage: true })} icon={<Search size={16} />} />
      )}
      {canEdit && (
        <>
          <DirectoryNewMenu>
            <MenuItem icon={<FolderPlus size={14} />} onSelect={() => setDialog("newFolder")}>New folder</MenuItem>
            <MenuItem icon={<FilePlus size={14} />} onSelect={() => setDialog("newFile")}>New text file</MenuItem>
          </DirectoryNewMenu>
          <IconButton aria-label="Upload files" onClick={() => setDialog("upload")} icon={<Upload size={16} />} />
          <IconButton aria-label="Delete selected" shortcut="Delete" onClick={() => setDialog("delete")} disabled={selectedCount === 0} icon={<Trash2 size={16} />} />
        </>
      )}
      <IconButton aria-label="Toggle preview" pressed={previewOpen} onClick={togglePreview} icon={<PanelRight size={16} />} />
    </DirectoryToolbar>
  );
}
