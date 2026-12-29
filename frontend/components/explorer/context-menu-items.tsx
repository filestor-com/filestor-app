"use client";

import type { ReactNode } from "react";
import { MenuItem, MenuSeparator, MenuSub } from "@/components/ui/menu";

/** One item of an Explorer context menu, as its hook lists them. */
export type ContextMenuEntry = {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  danger?: boolean;
  separator?: boolean;
  children?: ContextMenuEntry[];
};

/** The `Menu` items for a list of entries: actions, separators and
 *  submenus (labels may repeat, as two notes' titles can). Leading, trailing and doubled separators are dropped, so a
 *  role that hides a group never leaves an empty divider. */
export function renderContextMenuItems(entries: ContextMenuEntry[]): ReactNode {
  const shown = entries.filter((entry, index) =>
    !entry.separator || (index > 0 && index < entries.length - 1 && !entries[index + 1]?.separator),
  );
  return shown.map((entry, index) => {
    if (entry.separator) return <MenuSeparator key={`separator-${index}`} />;
    if (entry.children) {
      return (
        <MenuSub key={`${index}:${entry.label}`} label={entry.label} disabled={entry.disabled} textValue={entry.label}>
          {renderContextMenuItems(entry.children)}
        </MenuSub>
      );
    }
    return (
      <MenuItem key={`${index}:${entry.label}`} onSelect={entry.onClick} disabled={entry.disabled} danger={entry.danger}>
        {entry.label}
      </MenuItem>
    );
  });
}
