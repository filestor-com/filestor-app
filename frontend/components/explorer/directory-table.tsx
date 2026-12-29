import type { ReactNode } from "react";
import { ArrowDown, ArrowUp } from "lucide-react";
import type { SortOrder } from "@/lib/store";
import { cx, focusRing } from "@/components/ui/styles";

export interface DirectoryColumn<Field extends string> {
  field: Field;
  label: string;
  className?: string;
}

export const FILE_COLUMNS: ReadonlyArray<DirectoryColumn<"name" | "type" | "size" | "modified">> = [
  { field: "name", label: "Name" },
  { field: "type", label: "Kind", className: "max-md:hidden" },
  { field: "size", label: "Size", className: "text-right" },
  { field: "modified", label: "Modified", className: "max-md:hidden" },
];

export function DirectoryTable<Field extends string>({
  label, columns, sortField, sortOrder, onSort, trailing, children,
}: {
  label?: string;
  columns: readonly DirectoryColumn<Field>[];
  sortField: Field;
  sortOrder: SortOrder;
  onSort: (field: Field) => void;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <table aria-label={label} className="w-full table-fixed text-sm">
      <thead>
        <tr className="border-b border-border-subtle text-left text-meta text-text-muted">
          <th className="w-10 py-1.5 pl-4 pr-1 max-md:w-14 max-md:pl-2" aria-label="Selection" />
          {columns.map((column) => {
            const sorted = sortField === column.field;
            return (
              <th
                key={column.field}
                aria-sort={sorted ? (sortOrder === "asc" ? "ascending" : "descending") : undefined}
                className={cx(
                  "px-2 py-1 font-medium",
                  column.field === "name" ? "" : column.field === "modified" ? "w-44" : (column.field === "size" || column.field === "key") ? "w-24" : "w-36",
                  column.className,
                )}
              >
                <button
                  type="button"
                  onClick={() => onSort(column.field)}
                  className={cx(
                    "inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-text-primary max-md:min-h-11",
                    column.field === "size" && "flex-row-reverse",
                    focusRing,
                  )}
                >
                  {column.label}
                  {sorted && (sortOrder === "asc" ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" />)}
                </button>
              </th>
            );
          })}
          {trailing}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}
