"use client";

import { useState } from "react";
import { Settings as SettingsIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { BOARD_NAME_MAX, BOARD_STATE_CODES, BOARD_STATE_LABELS, BOARD_STATE_NAME_MAX, type BoardStateCode } from "@filestor/shared/boards";
import type { IssueDatabase, TicketLayout } from "@filestor/shared/issues";
import { useBoardGroupOptions } from "@/components/board/use-board-directory";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Feedback, field, ReadFailure } from "./controls";
import { useBoardPair, useDatabaseSettings, useWorkflow } from "./use-database-settings";

function Workflow({ db, layout, close }: { db: string; layout: TicketLayout; close: () => void }) {
  const model = useWorkflow(db, layout, close);
  const [category, setCategory] = useState<BoardStateCode>("todo");
  return <Dialog open title="Workflow states" className="max-w-3xl" onClose={close} closeDisabled={model.save.busy} restoreFocus containKeys>
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); model.submit(); }}>
      <p>Keep at least one state per category. Select default states to filter the initial list.</p>
      <fieldset className="space-y-3" disabled={model.save.busy}>
        {model.states.map((s, i) => <div key={s.id ?? i} className="flex flex-wrap items-center gap-2">
          <span>{BOARD_STATE_LABELS[s.category]}</span>
          <input className={field} aria-label={"State " + (i + 1)} value={s.name} required maxLength={BOARD_STATE_NAME_MAX} onChange={(e) => model.rename(i, e.target.value)} />
          {s.id && <label><input type="checkbox" checked={model.defaults.includes(s.id)} onChange={() => model.toggle(s.id!)} /> Default</label>}
          <Button size="sm" disabled={!i} onClick={() => model.move(i, -1)}>Up</Button>
          <Button size="sm" disabled={i === model.states.length - 1} onClick={() => model.move(i, 1)}>Down</Button>
          <Button size="sm" aria-label={"Remove " + s.name} onClick={() => model.remove(i)}>Remove</Button>
        </div>)}
        <select className={field} aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value as BoardStateCode)}>
          {BOARD_STATE_CODES.map((code) => <option key={code} value={code}>{BOARD_STATE_LABELS[code]}</option>)}
        </select>{" "}
        <Button disabled={model.full} onClick={() => model.add(category)}>Add state</Button>
        {model.removed.map((s) => <div key={s.id}>
          <label>Move from {s.name} · {s.active} active · {s.archived} archived{" "}
            <select required className={field} value={s.moveTo} onChange={(e) => model.target(s.id, e.target.value)}>
              <option value="">Choose destination</option>
              {model.kept.map((target) => <option value={target.id} key={target.id}>{target.name}</option>)}
            </select>
          </label>
        </div>)}
        <div><Button type="submit" disabled={model.invalid} variant="primary">Save workflow</Button>{" "}
          <Button onClick={close}>Cancel</Button></div>
      </fieldset>
      <Feedback command={model.save} />
    </form>
  </Dialog>;
}

function Settings({ database, layout, close }: { database: IssueDatabase; layout: TicketLayout; close: () => void }) {
  const [workflow, setWorkflow] = useState(false);
  const router = useRouter();
  const [initial] = useState(database);
  const [deleting, setDeleting] = useState(false);
  const [restricted, setRestricted] = useState(initial.readMode === "restricted");
  const pair = useBoardPair(initial);
  const groups = useBoardGroupOptions(restricted && !initial.archivedAt);
  const { save, archive, remove, busy } = useDatabaseSettings(database, close, () => router.replace("/issues"));
  return <Dialog open title="Database settings" className="max-w-2xl" onClose={close} closeDisabled={busy} restoreFocus containKeys>
    <div className="space-y-4">
      <p className="break-all text-text-muted">{initial.name} · {initial.key}</p>
      {!initial.archivedAt && <Button disabled={busy} onClick={() => setWorkflow(true)}>Workflow states</Button>}
      {workflow && <Workflow db={database.id} layout={layout} close={() => setWorkflow(false)} />}
      {!initial.archivedAt && <form className="space-y-3" onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        save.submit({ ...(pair.changed ? { pairedBoardId: pair.selected || null } : {}),
          name: String(data.get("name")).trim(), readMode: restricted ? "restricted" : "open",
          groupIds: restricted ? data.getAll("group").map(String) : [], expectedSettingsRev: initial.settingsRev });
      }}>
        <fieldset disabled={busy} className="flex flex-wrap items-center gap-3">
          <label>Name <input className={field} name="name" required defaultValue={initial.name} maxLength={BOARD_NAME_MAX} /></label>
          <label>Paired Board <select className={field} value={pair.selected} disabled={pair.loading || pair.failed}
            onChange={(e) => pair.choose(e.target.value)}>
            <option value="">No Board</option>
            {pair.unavailable && <option value={pair.selected}>Current Board (not listed)</option>}
            {pair.options.map(b => <option key={b.id} value={b.id}>{b.name} ({b.key})</option>)}
          </select></label>
          {pair.loading && <span role="status">Loading Boards…</span>}
          {pair.failed && <p role="alert">Couldn’t load Board options. <Button type="button" onClick={pair.retry}>Retry</Button></p>}
          {pair.more && <Button type="button" disabled={pair.loadingMore} onClick={pair.loadMore}>More Boards</Button>}
          <p className="w-full">Only one Board can be paired. Changing Boards hides previous links until you reconnect the original Board.</p>
          <label>Viewer access <select className={field} value={restricted ? "restricted" : "open"} onChange={(e) => setRestricted(e.target.value === "restricted")}>
            <option value="open">All workspace viewers</option><option value="restricted">Selected groups only</option>
          </select></label>
          {restricted && groups.status === "error" && <ReadFailure retry={groups.retry} />}
          {restricted && groups.groups.map((group) => <label key={group.id}>
            <input type="checkbox" name="group" value={group.id} defaultChecked={initial.groupIds?.includes(group.id)} /> {group.name}
          </label>)}
          <Button type="submit" variant="primary" disabled={restricted && groups.status !== "ready"}>Save settings</Button>
        </fieldset>
        <Feedback command={save} />
      </form>}
      <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-4">
        <Button disabled={busy} onClick={() => archive.submit(initial)}>{initial.archivedAt ? "Restore database" : "Archive database"}</Button>
        {initial.archivedAt && <Button variant="danger" disabled={busy} onClick={() => setDeleting(true)}>Delete database</Button>}
        <Button disabled={busy} onClick={close} className="ml-auto">Cancel</Button>
      </div>
      <ConfirmDialog open={deleting} danger title="Delete database?" confirmLabel="Delete permanently"
        message={"This permanently deletes " + initial.name + " and all its tickets. Linked Board work will remain."}
        onCancel={() => setDeleting(false)} onConfirm={() => {
          setDeleting(false);
          remove.submit(initial.settingsRev);
        }} />
      <Feedback command={archive} /><Feedback command={remove} />
    </div>
  </Dialog>;
}

export function DatabaseSettings({ database, layout }: { database: IssueDatabase; layout: TicketLayout }) {
  const [open, setOpen] = useState(false);
  return <>
    <Button onClick={() => setOpen(true)}><SettingsIcon size={16} aria-hidden /> Database settings</Button>
    {open && <Settings database={database} layout={layout} close={() => setOpen(false)} />}
  </>;
}
