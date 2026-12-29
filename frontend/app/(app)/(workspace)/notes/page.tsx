"use client";

import { NotesWorkspace } from "@/components/notes/notes-workspace";

/** Notes. The workspace shell around it resolves the session first and
 *  supplies the sidebar, the search palette and the page's `<main>`
 *  (docs/design/ui-refresh.md § 4.1). */
export default function NotesPage() {
  return <NotesWorkspace />;
}
