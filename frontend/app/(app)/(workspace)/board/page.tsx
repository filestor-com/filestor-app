"use client";

import { BoardDirectoryPage } from "@/components/board/board-directory-page";

/** The Board directory (docs/design/board-native-ui.md § Navigation). The
 *  workspace shell resolves the session and supplies the sidebar. */
export default function BoardRoutePage() {
  return <BoardDirectoryPage />;
}
