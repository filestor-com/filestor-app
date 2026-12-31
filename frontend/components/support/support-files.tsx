import { useRef } from "react";
import { Paperclip, X } from "lucide-react";
import type { SupportFile } from "@filestor/shared/contracts";
import type { TicketDraft } from "./use-ticket-drafts";
import type { SupportModel } from "./use-support";
import styles from "./support.module.css";

function bytes(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

const chip = "inline-flex max-w-full items-center gap-1.5 rounded-md border border-[var(--line)] px-2.5 py-1.5 text-xs";
function FileLabel({ file }: { file: Pick<SupportFile, "name" | "size"> }) {
  return <>
    <Paperclip size={12} className="shrink-0" aria-hidden />
    <span className="min-w-0">{file.name}</span>
    <span className="shrink-0 text-[var(--muted)]">({bytes(file.size)})</span>
  </>;
}

export function Files({ files, model }: { files: SupportFile[]; model: SupportModel }) {
  return <div className="mt-1 flex flex-wrap gap-2">
    {files.map(file => (
      <button type="button" key={file.id} className={chip + " hover:bg-gray-50/50"} disabled={!!model.pending}
        onClick={() => void model.download(file)}><FileLabel file={file} /></button>
    ))}
  </div>;
}

export function FilePicker({ draft, comment = false }: { draft: TicketDraft; comment?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <input ref={input} className="hidden" type="file" multiple aria-label="Attachments" onChange={event => {
        draft.add(Array.from(event.currentTarget.files ?? []));
        event.currentTarget.value = "";
      }} />
      <button type="button" className={styles.secondary} disabled={draft.full} onClick={() => input.current?.click()}>
        <Paperclip size={12} aria-hidden /> {comment ? "Attach files" : "Choose Files"}
      </button>
      {comment && <span className="text-xs text-[var(--muted)]">Max 10 MB each, up to 5 files</span>}
    </div>
    {draft.files.length > 0 && <div className="mt-2 flex flex-wrap gap-2">
      {draft.files.map((file, index) => (
        <span key={index} className={chip}>
          <FileLabel file={file} />
          <button type="button" className="ml-0.5 text-[var(--muted)] hover:text-red-500" aria-label={`Remove ${file.name}`}
            onClick={() => draft.remove(index)}><X size={12} aria-hidden /></button>
        </span>
      ))}
    </div>}
    {draft.error && <p className="mt-2 text-sm text-red-600" role="alert">{draft.error}</p>}
  </>;
}
