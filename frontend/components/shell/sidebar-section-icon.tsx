import { CircleDot, Folder, NotebookText, SquareKanban } from "lucide-react";

const icons = { Notes: NotebookText, Files: Folder, Issues: CircleDot, Board: SquareKanban };

/** Keep the rail links and expanded headings visually consistent. */
export function SidebarSectionIcon({ section }: { section: keyof typeof icons }) {
  const Icon = icons[section];
  return <Icon size={16} aria-hidden="true" className="shrink-0" />;
}
