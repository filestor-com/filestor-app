"use client";

import { useState } from "react";
import { CONTEXT_MAX_LENGTH, CONTEXT_MAX_PRIORITY, CONTEXT_TYPES, type ContextEntry, type ContextType } from "@filestor/shared/contracts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { fieldClasses } from "@/components/ui/styles";
import type { AgentContextModel } from "./use-agent-context";

export const typeNames = { notes: "Notes", files: "Files", issues: "Issues", boards: "Boards" } as const satisfies Record<ContextType, string>;

export function ContextEditor({ original, model }: { original: ContextEntry | null; model: AgentContextModel }) {
  const [type, setType] = useState<ContextType>(original?.type ?? "notes");
  const [instruction, setInstruction] = useState(original?.instruction ?? "");
  const [priority, setPriority] = useState(String(original?.priority ?? 1));
  const [deleting, setDeleting] = useState(!model.canEdit);
  const remaining = model.remaining({ type, instruction: instruction.trim(), priority: Number(priority) });
  const { pending, failure } = model;
  const close = () => model.edit(null);

  return <Dialog open title={deleting ? "Delete instruction?" : original ? "Edit instruction" : "Add instruction"}
    onClose={close} closeDisabled={pending} containKeys restoreFocus>
    <form className="grid gap-4" onSubmit={event => {
      event.preventDefault();
      if (deleting || pending || !instruction.trim()) return;
      model.save({ type, instruction: instruction.trim(), priority: Number(priority) });
    }}>
      <fieldset disabled={pending} hidden={deleting} className="min-w-0 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 text-control">Type
            <select className={fieldClasses + " h-10 min-w-0"} value={type} onChange={event => setType(event.target.value as ContextType)}>
              {CONTEXT_TYPES.map(name => <option key={name} value={name}>{typeNames[name]}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-control">Priority (1 is highest)
            <input name="priority" className={fieldClasses + " h-10 min-w-0"} type="number" required min={1}
              max={CONTEXT_MAX_PRIORITY} step={1} value={priority} onChange={event => setPriority(event.target.value)} />
          </label>
        </div>
        <label className="grid gap-1 text-control">Instruction
          <textarea required autoFocus rows={4} maxLength={CONTEXT_MAX_LENGTH} className={fieldClasses + " py-2"}
            value={instruction} onChange={event => setInstruction(event.target.value)} />
        </label>
        <p className="text-meta text-text-secondary">{remaining >= 0 ? remaining.toLocaleString() + " bytes remaining in this list" : (-remaining).toLocaleString() + " bytes over the limit. Shorten the list."}</p>
      </fieldset>
      {deleting && <p className="text-control [overflow-wrap:anywhere]">{original?.instruction}</p>}
      {failure && <p role="alert" className="text-danger">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        {deleting ? <>
          <Button key="back" autoFocus disabled={pending} onClick={() => model.canEdit ? setDeleting(false) : close()}>Cancel</Button>
          <Button key="confirm" variant="danger" disabled={pending} onClick={model.remove}>Delete instruction</Button>
        </> : <>
          {original && <Button variant="ghost" className="mr-auto text-danger" disabled={pending} onClick={() => setDeleting(true)}>Delete</Button>}
          <Button disabled={pending} onClick={close}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={pending || !instruction.trim()}>Save</Button>
        </>}
      </div>
    </form>
  </Dialog>;
}
