"use client";

import { useState } from "react";
import Link from "next/link";
import { FilePlus, Folder, FolderPlus, HardDrive } from "lucide-react";
import { LinkedDirectory } from "@/components/explorer/linked-directory";
import { Button } from "@/components/ui/button";
import { MenuItem } from "@/components/ui/menu";
import { PromptDialog } from "@/components/ui/prompt-dialog";
import { cx, focusRing } from "@/components/ui/styles";
import { DirectoryNewMenu, FolderMeta } from "@/components/explorer/directory-controls";
import { notesHref } from "@/lib/notes/location";
import { noteDestinationHint, noteNameError } from "@/lib/notes/path";
import type { NotesGraphResponse } from "@/lib/notes/types";
import { SidePanelToggle } from "./note-header";
import type { NotesLocation } from "./use-notes-location";
import type { useNoteCreation } from "./use-note-creation";
import { useNotesFolder } from "./use-notes-folder";

type Creation = Pick<ReturnType<typeof useNoteCreation>, "createFolder" | "createNoteAt">;

function NewEntry({ creation, parent }: { creation: Creation; parent: string }) {
  const [kind, setKind] = useState<"folder" | "note" | null>(null);
  const title = kind === "folder" ? "New folder" : "New note";
  return (
    <>
      <DirectoryNewMenu>
        <MenuItem icon={<FolderPlus size={14} />} onSelect={() => setKind("folder")}>New folder</MenuItem>
        <MenuItem icon={<FilePlus size={14} />} onSelect={() => setKind("note")}>New note</MenuItem>
      </DirectoryNewMenu>
      <PromptDialog
        open={kind !== null}
        title={title}
        label={`${title} name`}
        defaultValue={kind === "note" ? "Untitled" : ""}
        validate={kind === "note" ? noteNameError : undefined}
        hintForValue={kind === "note" ? value => noteDestinationHint(parent, value) : undefined}
        submitLabel="Create"
        onCancel={() => setKind(null)}
        onSubmit={(name) => {
          setKind(null);
          if (kind === "note") void creation.createNoteAt(parent, name);
          if (kind === "folder") void creation.createFolder(parent, name);
        }}
      />
    </>
  );
}

export function NotesFolder({ location, index, failed, retry, sidePanelOpen, onToggle, role, creation }: {
  location: NotesLocation;
  index?: NotesGraphResponse;
  failed: boolean;
  retry: () => void;
  sidePanelOpen: boolean;
  onToggle: () => void;
  role: string | null;
  creation?: Creation;
}) {
  const { root, folder, flat } = location;
  const listing = useNotesFolder(root, folder, flat, failed ? undefined : index);
  const vault = { name: root.name, href: notesHref(root.id, { folder: "", flat }) };
  const path = [vault, ...(listing?.ancestors ?? [])];
  const here = path[path.length - 1];
  return (
    <LinkedDirectory
      section="notes"
      location={here.href}
      title={here.name}
      crumbs={path.slice(0, -1)}
      icon={listing?.ancestors.length ? <Folder size={22} /> : <HardDrive size={22} />}
      meta={<FolderMeta provider={root.provider} role={role} count={listing?.items.length} more={listing?.truncated} />}
      emptyMessage={listing && !listing.truncated && (flat ? "No notes in this folder or its subfolders." : "This folder is empty.")}
      actions={
        <>
          {creation && listing && <NewEntry key={here.href} creation={creation} parent={listing.parentPath} />}
          <SidePanelToggle open={sidePanelOpen} onToggle={onToggle} />
        </>
      }
      label={flat ? "Notes in this folder and subfolders" : "Folder contents"}
      entries={listing?.items ?? []}
    >
      {failed ? (
        <div role="alert" className="p-3">Couldn&apos;t load notes. <Button size="sm" onClick={retry}>Retry</Button></div>
      ) : !index ? (
        <p role="status" className="p-3">Loading notes…</p>
      ) : !listing ? (
        <p role="alert" className="p-3">
          {index.truncated ? "This folder isn’t in the partial index." : "This folder is unavailable."}{" "}
          <Link href={vault.href} className={cx("text-accent underline", focusRing)}>Open vault</Link>
        </p>
      ) : listing.truncated && <p role="status" className="p-3">Only part of this vault is indexed.</p>}
    </LinkedDirectory>
  );
}
