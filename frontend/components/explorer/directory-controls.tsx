"use client";

import { Fragment, type ReactNode } from "react";
import type { RootProvider } from "@filestor/shared/contracts";
import { Archive, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, LayoutGrid, List, Plus, SortAsc, SortDesc, Table } from "lucide-react";
import { useExplorerStore, type ViewMode, type SortOrder } from "@/lib/store";
import { folderAccessLabel, itemCountLabel, providerName } from "@/lib/folder-meta";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuRadioGroup, MenuRadioItem, MenuSeparator } from "@/components/ui/menu";
import { SegmentedControl, type SegmentedOption } from "@/components/ui/segmented-control";

export const FILE_SORT_LABELS = { name: "Name", size: "Size", modified: "Modified", type: "Type" };

// The stored view values stay as they were (`details`, `grid`), so a saved
// preference keeps working; only the names changed (§ 5.2).
const VIEW_OPTIONS: ReadonlyArray<SegmentedOption<ViewMode>> = [
  { value: "details", label: "Table", icon: <Table size={14} /> },
  { value: "grid", label: "Gallery", icon: <LayoutGrid size={14} /> },
  { value: "list", label: "List", icon: <List size={14} /> },
];

export function FolderMeta({ provider, role, count, more = false }: {
  provider: RootProvider;
  role: string | null;
  count?: number;
  more?: boolean;
}) {
  const parts = [providerName(provider), folderAccessLabel(role), count !== undefined && itemCountLabel(count, more)];
  return (
    <p className="flex flex-wrap items-center gap-x-1.5">
      {parts.filter(Boolean).map((part, index) => (
        <Fragment key={index}>
          {index > 0 && <span aria-hidden="true">·</span>}
          <span>{part}</span>
        </Fragment>
      ))}
    </p>
  );
}

export function DirectoryNewMenu({ children }: { children: ReactNode }) {
  return (
    <Menu trigger={
      <Button variant="secondary" size="sm" className="px-2.5">
        <Plus size={14} aria-hidden="true" /> New <ChevronDown size={14} aria-hidden="true" />
      </Button>
    }>
      {children}
    </Menu>
  );
}

export function ArchiveToggle({ label, active, onChange }: {
  label: string;
  active: boolean;
  onChange: (active: boolean) => void;
}) {
  return <IconButton aria-label={label} pressed={active} icon={<Archive size={16} />} onClick={() => onChange(!active)} />;
}

export function NavigationButtons({ navigation }: {
  navigation: {
    back(): void; forward(): void; up(): void;
    canBack: boolean; canForward: boolean; canUp: boolean;
  };
}) {
  return (
    <div role="group" aria-label="Folder navigation" className="flex items-center gap-0.5">
      <IconButton aria-label="Back" onClick={navigation.back} disabled={!navigation.canBack} icon={<ArrowLeft size={16} />} />
      <IconButton aria-label="Forward" onClick={navigation.forward} disabled={!navigation.canForward} icon={<ArrowRight size={16} />} />
      <IconButton aria-label="Up" onClick={navigation.up} disabled={!navigation.canUp} icon={<ArrowUp size={16} />} />
    </div>
  );
}

/** Share the saved layout, while each directory owns its available sort fields. */
export function DirectoryToolbar<Field extends string>({
  labels, sortField, sortOrder, setSortField, setSortOrder, children,
}: {
  labels: Partial<Record<Field, string>>;
  sortField: Field;
  sortOrder: SortOrder;
  setSortField: (field: Field) => void;
  setSortOrder: (order: SortOrder) => void;
  children?: ReactNode;
}) {
  const viewMode = useExplorerStore((state) => state.viewMode);
  const setViewMode = useExplorerStore((state) => state.setViewMode);
  const fields = Object.keys(labels) as Field[];
  return (
    <>
      <SegmentedControl<ViewMode>
        aria-label="View"
        value={viewMode}
        onChange={setViewMode}
        options={VIEW_OPTIONS}
      />
      <div className="flex-1" />
      <div className="flex flex-wrap items-center gap-1">
        <Menu
          label="Sort"
          trigger={
            // The name includes the visible field label (§ 6) and says what it sorts.
            <Button
              variant="ghost"
              size="sm"
              className="px-2"
              aria-label={`Sort by ${labels[sortField]}, ${sortOrder === "asc" ? "ascending" : "descending"}`}
            >
              {sortOrder === "asc" ? <SortAsc size={14} aria-hidden="true" /> : <SortDesc size={14} aria-hidden="true" />}
              {labels[sortField]}
            </Button>
          }
        >
          <MenuRadioGroup label="Sort by" value={sortField} onValueChange={setSortField}>
            {fields.map((field) => (
              <MenuRadioItem key={field} value={field}>{labels[field]}</MenuRadioItem>
            ))}
          </MenuRadioGroup>
          <MenuSeparator />
          <MenuRadioGroup label="Order" value={sortOrder} onValueChange={setSortOrder}>
            <MenuRadioItem value="asc">Ascending</MenuRadioItem>
            <MenuRadioItem value="desc">Descending</MenuRadioItem>
          </MenuRadioGroup>
        </Menu>
        {children}
      </div>
    </>
  );
}
