"use client";

import type { ReactNode } from "react";
import { Copy, FileText, Globe, Link2, MoreHorizontal, PanelRight, Paperclip, Pencil, Trash2 } from "lucide-react";
import type { PageCrumbs } from "@/components/shell/page-breadcrumb";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { cx, focusRing } from "@/components/ui/styles";
import { formatDateTime } from "@/lib/format";
import type { NoteSaveStatus } from "@/lib/notes/note-header";
import type { NoteIndexEntry, NoteTab } from "@/lib/notes/types";

export interface NoteHeaderProps {
  tab: NoteTab;
  headingLevel: 1 | 2;
  /** The vault and the folders above the note. */
  crumbs: PageCrumbs;
  saveStatus: NoteSaveStatus;
  /** The note's entry in the vault index (tags, last edit), if it has one. */
  entry: NoteIndexEntry | null;
  /** Whether the user has a live page of this note; null while unknown. */
  published: boolean | null;
  onFollowTag: (tag: string) => void;
  /** Copy a draft the note can no longer save; null when there is none. */
  unsavedCopy: (() => void) | null;
  /** Attach, for editors; disabled in Reading. */
  attach: { disabled: boolean; onAttach: () => void } | null;
  viewModeSwitch: ReactNode;
  onShare: (() => void) | null;
  onPublish: (() => void) | null;
  onCopyAsLink: () => void;
  onRenameNote?: () => void;
  onDeleteNote?: () => void;
  /** The side panel's toggle; null where the page shows no side panel. */
  sidePanel: { open: boolean; onToggle: () => void } | null;
}

/**
 * Shows or hides the note tabs' side panel (Outline, Backlinks, Scratch
 * pad; § 5.3). A toggle with one name, its state in `aria-pressed`. The
 * panel shows from 768 px, so the toggle does too.
 */
export function SidePanelToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <IconButton
      aria-label="Side panel"
      pressed={open}
      onClick={onToggle}
      icon={<PanelRight size={16} />}
      className="max-md:hidden"
    />
  );
}

/**
 * The note page's header (docs/design/ui-refresh.md § 4.3, § 5.3), on the
 * shared `PageHeader`: the breadcrumb (vault › folders › note) with the save
 * state, Attach, Source / Split / Reading, Share, Publish, the side-panel
 * toggle and More. The final crumb holds the icon and heading where focus
 * lands after navigation (§ 6). Below is the properties row (Tags, which
 * filter the notes tree, Edited and Published). A View: every value and
 * command comes from `NoteView` and its ViewModels.
 */
export function NoteHeader({
  tab,
  headingLevel,
  crumbs,
  saveStatus,
  entry,
  published,
  onFollowTag,
  unsavedCopy,
  attach,
  viewModeSwitch,
  onShare,
  onPublish,
  onCopyAsLink,
  onRenameNote,
  onDeleteNote,
  sidePanel,
}: NoteHeaderProps) {
  const tags = entry?.tags ?? [];
  const editedAt = entry?.modifiedAt ? entry.modifiedAt : null;
  const hasProperties = tags.length > 0 || editedAt !== null || published === true;
  return (
    <PageHeader
      className="shrink-0 border-b border-border-subtle bg-bg-primary px-6 pb-3 pt-4 max-md:px-4"
      titleLevel={headingLevel}
      crumbs={crumbs}
      actions={
        <>
          {/* Always rendered, so a change of state is announced (§ 6). */}
          <span
            role="status"
            className={cx("text-meta", saveStatus.tone === "danger" ? "text-danger" : "text-text-muted")}
          >
            {saveStatus.label}
          </span>
          {unsavedCopy && (
            // Edit rights or access went away with an unsaved draft
            // (Appendix A, Identity): it stays open read-only and can be
            // copied out, so it is never lost silently.
            <Button variant="secondary" size="sm" onClick={unsavedCopy}>
              <Copy size={14} aria-hidden="true" />
              Copy unsaved text
            </Button>
          )}
          {attach && (
            <Button
              variant="ghost"
              size="sm"
              title={attach.disabled ? "Switch to source or split to attach." : "Attach a file from Explorer"}
              aria-keyshortcuts="Control+Shift+A Meta+Shift+A"
              disabled={attach.disabled}
              onClick={attach.onAttach}
            >
              <Paperclip size={14} aria-hidden="true" />
              Attach
            </Button>
          )}
          {viewModeSwitch}
          {onShare && (
            <Button variant="secondary" size="sm" title="Share link" onClick={onShare}>
              <Link2 size={14} aria-hidden="true" />
              Share
            </Button>
          )}
          {onPublish && (
            <Button variant="secondary" size="sm" title="Publish to web" onClick={onPublish}>
              <Globe size={14} aria-hidden="true" />
              Publish
            </Button>
          )}
          {sidePanel && <SidePanelToggle open={sidePanel.open} onToggle={sidePanel.onToggle} />}
          <Menu
            align="end"
            label={`More actions for ${tab.title}`}
            trigger={<IconButton aria-label="More actions" icon={<MoreHorizontal size={16} />} />}
          >
            <MenuItem icon={<Link2 size={14} />} onSelect={onCopyAsLink}>Copy as link</MenuItem>
            {(onRenameNote || onDeleteNote) && <MenuSeparator />}
            {onRenameNote && <MenuItem icon={<Pencil size={14} />} onSelect={onRenameNote}>Rename note…</MenuItem>}
            {onDeleteNote && (
              <MenuItem icon={<Trash2 size={14} />} danger onSelect={onDeleteNote}>Delete note</MenuItem>
            )}
          </Menu>
        </>
      }
      icon={<FileText size={22} />}
      title={tab.title}
      meta={
        hasProperties ? (
          <dl aria-label="Properties" className="flex flex-wrap items-center gap-x-5 gap-y-1 text-meta">
            {tags.length > 0 && (
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <dt className="text-text-muted">Tags</dt>
                <dd className="flex flex-wrap items-center gap-1">
                  {tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      title={`Show notes tagged #${tag}`}
                      onClick={() => onFollowTag(tag)}
                      className={cx(
                        "rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent hover:underline max-md:min-h-11",
                        focusRing,
                      )}
                    >
                      #{tag}
                    </button>
                  ))}
                </dd>
              </div>
            )}
            {editedAt !== null && (
              <div className="flex items-center gap-1.5">
                <dt className="text-text-muted">Edited</dt>
                <dd className="text-text-secondary">
                  <time dateTime={new Date(editedAt).toISOString()}>{formatDateTime(editedAt)}</time>
                </dd>
              </div>
            )}
            {published === true && (
              <div className="flex items-center gap-1.5">
                <dt className="sr-only">Publishing</dt>
                <dd>
                  <Badge tone="accent">
                    <Globe size={12} aria-hidden="true" />
                    Published
                  </Badge>
                </dd>
              </div>
            )}
          </dl>
        ) : undefined
      }
    />
  );
}
