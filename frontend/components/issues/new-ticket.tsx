"use client";

import { useEffect, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { BOARD_TITLE_MAX } from "@filestor/shared/boards";
import { TICKET_TYPES, type TicketType } from "@filestor/shared/issues";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Feedback, field } from "./controls";
import type { TicketTreeModel } from "./use-ticket-tree";

export function NewTicket({ tree, child }: { tree: TicketTreeModel; child?: boolean }) {
  const [open, setOpen] = useState(false);
  const title = useRef<HTMLInputElement>(null);
  const { create, created } = tree;
  const label = child ? "Add sub-issue" : "Create issue";
  useEffect(() => { if (created) setOpen(false); }, [created]);
  function close() {
    setOpen(false);
    create.reset();
  }
  return <>
    <Button variant="primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden /> {label}</Button>
    {open && <Dialog open title={label} onClose={close} initialFocusRef={title} closeDisabled={create.busy} restoreFocus containKeys>
      <form onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        create.submit({ title: String(data.get("title")).trim(), type: data.get("type") as TicketType });
      }}>
        <fieldset disabled={create.busy} className="space-y-4">
          <label className="block">Issue title
            <input ref={title} name="title" required maxLength={BOARD_TITLE_MAX} pattern=".*\S.*" className={field + " mt-1 block w-full"} />
          </label>
          <label className="block">Issue type
            <select name="type" className={field + " mt-1 block w-full capitalize"} defaultValue="task">
              {TICKET_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <div className="flex justify-end gap-2">
            <Button onClick={close}>Cancel</Button>
            <Button type="submit" variant="primary">Create issue</Button>
          </div>
        </fieldset>
        <Feedback command={create} />
      </form>
    </Dialog>}
  </>;
}
