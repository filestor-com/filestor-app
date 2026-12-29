"use client";

import { useEffect, useId, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  File as FileIcon,
  FilePlus,
  FileText,
  Folder,
  HardDrive,
  SquareKanban,
  Server,
  Upload,
  UserPlus,
} from "lucide-react";
import { storageBasename } from "@filestor/shared/paths";
import { noteDestinationHint, noteNameError } from "@/lib/notes/path";
import type { AuditEvent, StorageRoot } from "@/lib/api";
import { auditActionLabel } from "@/lib/audit-actions";
import { formatDateTime } from "@/lib/format";
import { settingsSection } from "@/lib/settings-sections";
import { PageHeader } from "@/components/shell/page-header";
import { FolderTreePicker } from "@/components/organization/folder-tree-picker";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClasses } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorBanner } from "@/components/ui/error-banner";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { cx, focusRing } from "@/components/ui/styles";
import { useHome, type HomeCreateKind, type HomeVolume, type VersioningSummary } from "./use-home";
import type { RecentEntry } from "./use-recent-items";

const PROVIDER_LABELS: Record<StorageRoot["provider"], string> = {
  r2: "Cloudflare R2",
  s3: "Amazon S3",
  agent: "Storage agent",
};

const VERSIONING_LABELS: Record<VersioningSummary, string> = {
  on: "Versioning on",
  suspended: "Versioning suspended",
  off: "Versioning off",
  unsupported: "No versioning",
  unknown: "Versioning unknown",
};

/** "Good morning" before noon, "Good afternoon" until six, then "Good evening". */
export function greetingFor(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function firstName(name: string | null): string | null {
  const first = name?.trim().split(/\s+/)[0];
  return first ? first : null;
}

const cardClasses = "rounded-[var(--radius-panel)] border border-border bg-bg-primary";
const rowClasses = cx(
  "flex w-full min-w-0 items-center gap-3 rounded-[var(--radius-button)] px-3 py-2 text-left transition-colors",
  "max-md:min-h-11",
  focusRing,
);

function Section({ id, title, action, children }: { id: string; title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="text-h2 font-medium text-text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Home (docs/design/ui-refresh.md § 5.1): greeting and date, Jump back in,
 * Create (editors and above; Add storage and Invite for managers), Storage,
 * and Recent activity for owners and admins. The workspace shell around it
 * resolves the session first and moves focus to the title on navigation.
 */
export function HomePage() {
  const home = useHome();
  const sectionIds = {
    recent: useId(),
    create: useId(),
    storage: useId(),
    activity: useId(),
  };
  // The date is fixed for the page's lifetime; a reload or the next visit
  // greets afresh.
  const [now] = useState(() => new Date());
  const [createKind, setCreateKind] = useState<HomeCreateKind | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const name = firstName(home.userName);
  const hasVolumes = home.roots.length > 0;
  const showCreate = home.canCreate || home.isManager;

  // A change of user, workspace or role closes a creation dialog left open:
  // its choices (vault, folder, name) belonged to the earlier identity.
  useEffect(() => {
    setCreateKind(null);
    setUploadOpen(false);
  }, [home.identityKey]);

  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-6 sm:px-10">
        <PageHeader
          title={name ? `${greetingFor(now)}, ${name}` : greetingFor(now)}
          meta={now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
        />

        <Section
          id={sectionIds.recent}
          title="Jump back in"
          action={home.recent.some((entry) => entry.status === "unavailable") ? (
            <Button size="sm" variant="ghost" onClick={home.recheckRecent}>Check again</Button>
          ) : undefined}
        >
          {home.openError && <ErrorBanner onDismiss={home.dismissOpenError}>{home.openError}</ErrorBanner>}
          <RecentList
            entries={home.recent}
            status={home.volumesStatus}
            opening={home.opening}
            onOpen={(entry) => void home.openRecent(entry)}
          />
        </Section>

        {showCreate && (
          <Section id={sectionIds.create} title="Create">
            <div className="flex flex-wrap gap-2">
              {home.canCreate && (
                <>
                  <Button onClick={() => setCreateKind("note")} disabled={!hasVolumes}>
                    <FilePlus size={16} aria-hidden="true" /> New note
                  </Button>
                  <Button onClick={() => setCreateKind("board")} disabled={!hasVolumes}>
                    <SquareKanban size={16} aria-hidden="true" /> New Kanban note
                  </Button>
                  <Button onClick={() => setUploadOpen(true)} disabled={!hasVolumes}>
                    <Upload size={16} aria-hidden="true" /> Upload
                  </Button>
                </>
              )}
              {home.isManager && (
                <Link href={settingsSection("storage").href} className={buttonClasses()}>
                  <HardDrive size={16} aria-hidden="true" /> Add storage
                </Link>
              )}
              {home.canInvite && (
                <Link href={settingsSection("organization").href} className={buttonClasses()}>
                  <UserPlus size={16} aria-hidden="true" /> Invite
                </Link>
              )}
            </div>
            {home.canCreate && !hasVolumes && home.volumesStatus === "ready" && (
              <p className="text-control text-text-secondary">
                {home.isManager ? "Add a storage volume to create notes and upload files." : "Ask an admin to add a storage volume to create notes and upload files."}
              </p>
            )}
          </Section>
        )}

        <Section id={sectionIds.storage} title="Storage">
          <VolumeList
            volumes={home.volumes}
            status={home.volumesStatus}
            onRetry={home.retryVolumes}
            onOpen={home.openVolume}
          />
        </Section>

        {home.canSeeActivity && (
          <Section
            id={sectionIds.activity}
            title="Recent activity"
            action={
              <Link href={settingsSection("audit-log").href} className={cx("text-control font-medium text-accent hover:underline", focusRing, "max-md:inline-flex max-md:min-h-11 max-md:items-center")}>
                Open audit log
              </Link>
            }
          >
            <ActivityList rows={home.activity} status={home.activityStatus} onRetry={home.retryActivity} />
          </Section>
        )}
      </div>

      {createKind && (
        <CreateNoteDialog
          kind={createKind}
          roots={home.roots}
          creating={home.creating}
          error={home.createError}
          onDismissError={home.dismissCreateError}
          onCreate={async (rootId, noteName) => {
            if (await home.create({ rootId, name: noteName, kind: createKind })) setCreateKind(null);
          }}
          onClose={() => {
            home.dismissCreateError();
            setCreateKind(null);
          }}
        />
      )}
      {uploadOpen && (
        <UploadTargetDialog
          roots={home.roots}
          onChoose={(rootId, relativePath) => {
            setUploadOpen(false);
            home.startUpload(rootId, relativePath);
          }}
          onClose={() => setUploadOpen(false)}
        />
      )}
    </div>
  );
}

function RecentIcon({ entry }: { entry: RecentEntry }) {
  const props = { size: 16, "aria-hidden": true, className: "shrink-0 text-text-secondary" } as const;
  if (entry.item.kind === "folder") return <Folder {...props} />;
  if (entry.item.kind === "note") return <FileText {...props} />;
  return <FileIcon {...props} />;
}

function RecentList({ entries, status, opening, onOpen }: {
  entries: RecentEntry[];
  status: "loading" | "error" | "ready";
  opening: string | null;
  onOpen: (entry: RecentEntry) => void;
}) {
  if (status === "loading" && entries.length === 0) {
    return <p role="status" className="text-control text-text-secondary">Loading…</p>;
  }
  if (entries.length === 0) {
    return (
      <p className="text-control text-text-secondary">
        {status === "error"
          ? "Recent items show once your volumes load."
          : "Notes, files and folders you open show up here."}
      </p>
    );
  }
  return (
    <ul className={cx(cardClasses, "grid min-w-0 grid-cols-1 gap-1 p-1 sm:grid-cols-2")}>
      {entries.map((entry) => {
        const ready = entry.status === "ready";
        const meta = entry.status === "checking" ? "Checking…"
          : entry.status === "unavailable" ? null
          : opening === entry.key ? "Opening…" : entry.location;
        return (
          <li key={entry.key} className="min-w-0">
            <button
              type="button"
              disabled={!ready || opening !== null}
              onClick={() => onOpen(entry)}
              className={cx(rowClasses, ready ? "hover:bg-bg-hover" : "cursor-default", "disabled:opacity-100")}
            >
              <RecentIcon entry={entry} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className={cx("truncate text-body", ready ? "text-text-primary" : "text-text-secondary")}>{entry.name}</span>
                {meta && <span className="truncate text-meta text-text-muted">{meta}</span>}
              </span>
              {entry.status === "unavailable" && <Badge>Unavailable</Badge>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function VolumeList({ volumes, status, onRetry, onOpen }: {
  volumes: HomeVolume[];
  status: "loading" | "error" | "ready";
  onRetry: () => void;
  onOpen: (root: StorageRoot) => void;
}) {
  if (status === "loading") return <p role="status" className="text-control text-text-secondary">Loading volumes…</p>;
  if (status === "error") {
    return (
      <ErrorBanner>
        <span className="flex flex-wrap items-center gap-2">
          Couldn&apos;t load your storage volumes.
          <Button size="sm" onClick={onRetry}>Retry</Button>
        </span>
      </ErrorBanner>
    );
  }
  if (volumes.length === 0) return <p className="text-control text-text-secondary">No storage volumes yet.</p>;
  return (
    <ul className={cx(cardClasses, "flex min-w-0 flex-col divide-y divide-border-subtle")}>
      {volumes.map(({ root, restricted, agent, versioning }) => (
        <li key={root.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
          <button
            type="button"
            onClick={() => onOpen(root)}
            className={cx("flex min-w-0 flex-1 basis-48 items-center gap-2 rounded-[var(--radius-button)] text-left hover:underline", focusRing, "max-md:min-h-11")}
          >
            {root.provider === "agent"
              ? <Server size={16} aria-hidden="true" className="shrink-0 text-text-secondary" />
              : <HardDrive size={16} aria-hidden="true" className="shrink-0 text-text-secondary" />}
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-body font-medium text-text-primary">{root.name}</span>
              <span className="truncate text-meta text-text-muted">{PROVIDER_LABELS[root.provider] ?? root.provider}</span>
            </span>
          </button>
          <span className="flex min-w-0 flex-wrap items-center gap-1.5">
            {restricted && <Badge>Restricted</Badge>}
            {agent === "online" && <Badge tone="success">Online</Badge>}
            {agent === "offline" && <Badge>Offline</Badge>}
            {agent === "unknown" && <Badge>Status unavailable</Badge>}
            {versioning && <span className="text-meta text-text-secondary">{VERSIONING_LABELS[versioning]}</span>}
          </span>
        </li>
      ))}
    </ul>
  );
}

const PATH_TARGET_TYPES = new Set(["file", "directory"]);

/** The event's target as a short label: a file's name (a moved or copied
 *  one's new folder too), else a name or email the event recorded, else its
 *  target id, shortened. */
function activityTarget(row: AuditEvent): string | null {
  const meta = row.metadata ?? {};
  const targetPath = row.targetId && (PATH_TARGET_TYPES.has(row.targetType ?? "") || row.targetId.includes("://")) ? row.targetId : null;
  if (targetPath) {
    const name = storageBasename(targetPath);
    if (row.action === "file.move" || row.action === "file.copy") {
      const parent = storageBasename(targetPath.slice(0, targetPath.length - name.length).replace(/\/+$/, ""));
      return parent ? `${parent}/${name}` : name;
    }
    return name;
  }
  if (typeof meta.path === "string") return storageBasename(meta.path);
  if (typeof meta.name === "string") return meta.name;
  if (typeof meta.email === "string") return meta.email;
  if (row.targetId) return row.targetId.length > 12 ? `${row.targetId.slice(0, 8)}…` : row.targetId;
  return null;
}

function ActivityList({ rows, status, onRetry }: {
  rows: AuditEvent[];
  status: "hidden" | "loading" | "error" | "ready";
  onRetry: () => void;
}) {
  if (status === "loading") return <p role="status" className="text-control text-text-secondary">Loading activity…</p>;
  if (status === "error") {
    return (
      <ErrorBanner>
        <span className="flex flex-wrap items-center gap-2">
          Couldn&apos;t load recent activity.
          <Button size="sm" onClick={onRetry}>Retry</Button>
        </span>
      </ErrorBanner>
    );
  }
  if (rows.length === 0) return <p className="text-control text-text-secondary">No activity yet.</p>;
  return (
    <ul className={cx(cardClasses, "flex min-w-0 flex-col divide-y divide-border-subtle")}>
      {rows.map((row) => {
        const target = activityTarget(row);
        return (
          <li key={row.id} className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2">
            <Activity size={14} aria-hidden="true" className="shrink-0 self-center text-text-muted" />
            <span className="min-w-0 flex-1 text-body text-text-primary [overflow-wrap:anywhere]">
              {auditActionLabel(row.action)}
              {target && <span className="text-text-secondary"> · {target}</span>}
            </span>
            <time dateTime={row.createdAt} className="shrink-0 text-meta text-text-muted">{formatDateTime(row.createdAt)}</time>
          </li>
        );
      })}
    </ul>
  );
}

function CreateNoteDialog({ kind, roots, creating, error, onDismissError, onCreate, onClose }: {
  kind: HomeCreateKind;
  roots: StorageRoot[];
  creating: boolean;
  error: string | null;
  onDismissError: () => void;
  onCreate: (rootId: string, name: string) => void | Promise<void>;
  onClose: () => void;
}) {
  const [rootId, setRootId] = useState(roots[0]?.id ?? "");
  const [name, setName] = useState("");
  // A vault that disappeared (deleted, or access revoked) falls back to the
  // first one still listed.
  useEffect(() => {
    if (!roots.some((root) => root.id === rootId)) setRootId(roots[0]?.id ?? "");
  }, [roots, rootId]);
  const noun = kind === "board" ? "Kanban note" : "note";
  const invalid = kind === "note" && name.trim() ? noteNameError(name) : null;
  const parent = roots.find(root => root.id === rootId)?.path;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!rootId || !name.trim() || creating || invalid) return;
    void onCreate(rootId, name);
  };
  return (
    <Dialog open onClose={onClose} closeDisabled={creating} title={kind === "board" ? "New Kanban note" : "New note"} restoreFocus containKeys>
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Select label="Vault" value={rootId} onChange={(event) => { setRootId(event.target.value); onDismissError(); }} disabled={creating} className="w-full">
          {roots.map((root) => <option key={root.id} value={root.id}>{root.name}</option>)}
        </Select>
        <Input
          label={kind === "board" ? "Kanban note name" : "Note name"}
          hint={kind === "note" && parent ? noteDestinationHint(parent, name) : undefined}
          error={invalid ?? undefined}
          value={name}
          onChange={(event) => { setName(event.target.value); onDismissError(); }}
          disabled={creating}
          autoFocus
          className="w-full"
        />
        {error && <ErrorBanner onDismiss={onDismissError}>{error}</ErrorBanner>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose} disabled={creating}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={creating || !rootId || !name.trim() || Boolean(invalid)}>
            {creating ? "Creating…" : `Create ${noun}`}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function UploadTargetDialog({ roots, onChoose, onClose }: {
  roots: StorageRoot[];
  onChoose: (rootId: string, relativePath: string) => void;
  onClose: () => void;
}) {
  const [rootId, setRootId] = useState(roots[0]?.id ?? "");
  const [relativePath, setRelativePath] = useState("");
  // A volume that disappears (deleted, or access revoked) takes its folder
  // with it: start again at the top of the first volume still listed.
  const selectedGone = !roots.some((candidate) => candidate.id === rootId);
  useEffect(() => {
    if (!selectedGone) return;
    setRootId(roots[0]?.id ?? "");
    setRelativePath("");
  }, [selectedGone, roots]);
  const root = selectedGone ? null : roots.find((candidate) => candidate.id === rootId) ?? null;
  return (
    <Dialog open onClose={onClose} title="Upload to a folder" restoreFocus containKeys>
      <div className="flex flex-col gap-4">
        <Select
          label="Storage volume"
          value={root?.id ?? ""}
          onChange={(event) => {
            setRootId(event.target.value);
            setRelativePath("");
          }}
          className="w-full"
        >
          {roots.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </Select>
        {root && <FolderTreePicker key={root.id} root={root} value={relativePath} onChange={setRelativePath} />}
        <p className="text-meta text-text-muted [overflow-wrap:anywhere]">
          Upload to {root ? (relativePath ? `${root.name} / ${relativePath}` : root.name) : "—"}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!root} onClick={() => root && onChoose(root.id, relativePath)}>
            Choose folder
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
