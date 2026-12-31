"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { HardDrive, Plus, SquareKanban } from "lucide-react";
import type { Board } from "@filestor/shared/boards";
import { BOARD_DIRECTORY_PATH, boardDirectoryHref, boardHref } from "@/lib/board/location";
import { ArchiveToggle, DirectoryNewMenu, FolderMeta } from "@/components/explorer/directory-controls";
import { MenuItem } from "@/components/ui/menu";
import { LinkedDirectory } from "@/components/explorer/linked-directory";
import { itemCountLabel } from "@/lib/folder-meta";
import { PageHeader } from "@/components/shell/page-header";
import { Button } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cx, focusRing } from "@/components/ui/styles";
import { CreateBoardDialog } from "./create-board-dialog";
import { useBoardDirectory, useBoardEntries, useBoardStorage, type BoardRootOption } from "./use-board-directory";

/**
 * `/board` (docs/design/board-native-ui.md § Navigation): the readable
 * boards, and Create board for managers. `?create=1`
 * opens Create board once.
 */
type DirectoryView = "active" | "archived";
const VIEWS: Array<{ value: DirectoryView; label: string }> = [{ value: "active", label: "Active" }, { value: "archived", label: "Archived" }];

export function BoardDirectoryPage() {
  const rootId = useSearchParams().get("root");
  return rootId === null ? <Directory /> : <StorageDirectory key={rootId} rootId={rootId} />;
}

function StorageDirectory({ rootId }: { rootId: string }) {
  const { storage, status, retry } = useBoardStorage(rootId);
  if (status === "loading") return <p className="p-6" role="status">Loading storage…</p>;
  if (status === "error") return <ErrorBanner>Couldn&apos;t load storage. <Button onClick={retry}>Retry</Button></ErrorBanner>;
  if (!storage) return (
    <div className="p-6">
      <PageHeader title="Storage unavailable" />
      <Link href={BOARD_DIRECTORY_PATH} className={cx("text-accent underline", focusRing)}>All boards</Link>
    </div>
  );
  return <Directory storage={storage} />;
}

function Directory({ storage }: { storage?: BoardRootOption }) {
  const router = useRouter();
  const params = useSearchParams();
  // Archived boards stay readable through the archive view (mockup D10), in the URL.
  const view: DirectoryView = params.get("archived") === "1" ? "archived" : "active";
  const directory = useBoardDirectory({ archived: view === "archived", rootId: storage?.id });
  const entries = useBoardEntries(directory.boards);
  const href = boardDirectoryHref(storage?.id, view === "archived");
  const [creating, setCreating] = useState(false);
  const createRequested = params.get("create") === "1";

  // Keep ?create=1 until the live role is known, then open or drop it.
  useEffect(() => {
    if (!createRequested || !directory.roleKnown) return;
    if (directory.canCreate) setCreating(true);
    router.replace(href);
  }, [createRequested, directory.canCreate, directory.roleKnown, router, href]);

  const created = (board: Board) => {
    setCreating(false);
    router.push(boardHref(board.id));
  };

  return (
    <div className="flex h-full w-full min-w-0 flex-col">
      <LinkedDirectory
        section="board"
        location={href}
        title={storage?.name ?? "Boards"}
        crumbs={[]}
        parentHref={storage && boardDirectoryHref(undefined, view === "archived")}
        icon={storage ? <HardDrive size={22} /> : <SquareKanban size={22} />}
        meta={storage
          ? <FolderMeta provider="r2" role={directory.role}
              count={directory.status === "ready" ? entries.length : undefined} more={directory.hasMore} />
          : directory.status === "ready" && itemCountLabel(entries.length, directory.hasMore)}
        emptyMessage={storage && directory.status === "ready" && (view === "archived" ? "No archived boards." : "No boards yet")}
        label="Boards"
        entries={entries}
        actions={storage ? (
          <>
            {directory.canCreate && (
              <DirectoryNewMenu>
                <MenuItem icon={<SquareKanban size={14} />} onSelect={() => setCreating(true)}>Create board</MenuItem>
              </DirectoryNewMenu>
            )}
            <ArchiveToggle label="Archived boards" active={view === "archived"}
              onChange={(archived) => router.replace(boardDirectoryHref(storage.id, archived))} />
          </>
        ) : (
          <>
            <SegmentedControl<DirectoryView> aria-label="Boards to show" size="sm" value={view} options={VIEWS}
              onChange={(next) => router.replace(boardDirectoryHref(undefined, next === "archived"))} />
            {directory.canCreate && (
              <Button variant="secondary" size="sm" onClick={() => setCreating(true)}>
                <Plus size={14} aria-hidden="true" /> Create board
              </Button>
            )}
          </>
        )}
        footer={directory.hasMore && directory.status === "ready" && (
          <div className="flex justify-center p-3">
            {storage ? <p role="status" className="text-meta">Loading more boards…</p> : (
              <Button onClick={directory.loadMore} disabled={directory.loadingMore}>
                {directory.loadingMore ? "Loading…" : "Load more"}
              </Button>
            )}
          </div>
        )}
      >
        {directory.status === "loading" && <p role="status" className="p-3 text-control text-text-muted">Loading boards…</p>}
        {directory.status === "error" && (
          <ErrorBanner>
            Boards couldn&apos;t be loaded. <Button size="sm" onClick={directory.retry}>Retry</Button>
          </ErrorBanner>
        )}
        {!storage && directory.status === "ready" && directory.boards.length === 0 && view === "archived" && (
          <p className="p-3 text-control text-text-muted">No archived boards.</p>
        )}
        {!storage && directory.status === "ready" && directory.boards.length === 0 && view === "active" && (
          <div className="m-3 flex flex-col items-start gap-3 rounded-[var(--radius-panel)] border border-border-subtle p-6">
            <h2 className="text-h2 font-medium text-text-primary">No boards yet</h2>
            <p className="text-control text-text-secondary">
              {directory.canCreate
                ? "Create a board to track work with issues, states and assignees."
                : "Boards shared with you will appear here."}
            </p>
            {directory.canCreate && <Button variant="primary" onClick={() => setCreating(true)}>Create board</Button>}
          </div>
        )}
      </LinkedDirectory>
      {creating && (
        <CreateBoardDialog
          initialRootId={storage?.id}
          onClose={() => { setCreating(false); directory.retry(); }}
          onCreated={created}
        />
      )}
    </div>
  );
}
