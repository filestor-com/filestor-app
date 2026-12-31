import { SUPPORT_LIMITS, SUPPORT_STATUSES, type SupportReply, type SupportStatus, type SupportTicket } from "@filestor/shared/contracts";
import { cx } from "@/components/ui/styles";
import { categories, dateTime, Meta, relativeDate } from "./support-display";
import { Files, FilePicker } from "./support-files";
import type { SupportModel } from "./use-support";
import styles from "./support.module.css";

function Comment({ model: m, ticket, reply }: { model: SupportModel; ticket: SupportTicket; reply: SupportReply }) {
  const author = reply.fromSupport ? (m.staff && reply.staffAuthor?.name) || "Filestor Support" : ticket.name;
  const email = reply.fromSupport ? reply.staffAuthor?.email : ticket.email;
  return (
    <div className={cx("rounded-md border p-3", reply.fromSupport
      ? "border-[#93c5fd] bg-[#eff6ff] text-[#0f172a]" : "border-[var(--line)] bg-[var(--paper)]")}>
      <div className={cx("mb-1 flex flex-wrap items-center gap-2 text-xs", reply.fromSupport ? "text-[#64748b]" : "text-[var(--muted)]")}>
        <span className={cx("font-semibold", reply.fromSupport ? "text-[#1d4ed8]" : "text-[var(--ink)]")}>{author}</span>
        {reply.fromSupport && (
          <span className="inline-flex items-center rounded-full bg-[#dbeafe] px-1.5 py-0.5 text-[10px] font-medium text-[#1d4ed8]">
            {m.staff ? "Admin" : "Filestor"}
          </span>
        )}
        {m.staff && email && <span>{email}</span>}
        <time dateTime={reply.createdAt}>{relativeDate(reply.createdAt)}</time>
      </div>
      {reply.message && <div className="text-sm whitespace-pre-wrap">{reply.message}</div>}
      {reply.files.length > 0 && <Files model={m} files={reply.files} />}
    </div>
  );
}

function CommentBox({ model: m }: { model: SupportModel }) {
  return (
    <fieldset className="mt-1 min-w-0 space-y-2" disabled={!!m.pending}>
      <div className="flex gap-2 max-sm:flex-col">
        <textarea rows={5} aria-label="Comment" value={m.comment.message} maxLength={SUPPORT_LIMITS.message}
          onChange={e => m.comment.update({ message: e.currentTarget.value })}
          placeholder={m.staff ? "Write a comment as admin..." : "Write a comment..."}
          className={styles.field + " resize-y sm:flex-1"}
          onKeyDown={event => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void m.post();
            }
          }} />
        <button type="button" className={styles.primary + " self-end"} disabled={!m.comment.canPost} onClick={() => void m.post()}>
          {m.pending === "post" ? "Posting..." : "Comment"}
        </button>
      </div>
      <FilePicker draft={m.comment} comment />
      <p className="mt-1! text-xs text-[var(--muted)]">Press Ctrl+Enter to submit</p>
    </fieldset>
  );
}

function StatusControl({ model: m, ticket }: { model: SupportModel; ticket: SupportTicket }) {
  return (
    <div className="flex flex-wrap items-end gap-3 border-t border-[var(--line)] pt-4">
      <label><span className={styles.label}>Status</span>
        <select value={m.selectedStatus} disabled={!!m.pending} className={styles.field + " max-w-[200px]"}
          onChange={event => m.comment.update({ status: event.target.value as SupportStatus })}>
          {Object.keys(SUPPORT_STATUSES).map(status => <option key={status} value={status}>{status.replace("-", " ")}</option>)}
        </select>
      </label>
      <button type="button" disabled={!!m.pending || ticket.status === m.selectedStatus} className={styles.primary}
        onClick={() => m.selectedStatus && void m.status(m.selectedStatus)}>
        {m.pending === "status" ? "Saving..." : "Save"}
      </button>
    </div>
  );
}

export function SupportThread({ model: m, ticket: t }: { model: SupportModel; ticket: SupportTicket }) {
  return (
    <div className="mx-1 mb-3 space-y-4 rounded-md border border-[var(--line)] bg-[var(--wash)] p-4">
      {m.staff ? (
        <div className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-3">
          <Meta label="From">
            {t.name}<span className="ml-2 text-xs text-[var(--muted)]">{t.email}</span>
            {t.guest && <span className="block text-xs text-[var(--muted)]">Guest · Unverified email</span>}
          </Meta>
          <Meta label="Category">{categories[t.category]}</Meta>
          <Meta label="Updated">{dateTime(t.updatedAt)}</Meta>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
          <Meta label="Case Number"><span className="font-mono text-xs font-semibold">{t.number}</span></Meta>
          <Meta label="Category">{categories[t.category]}</Meta>
          <Meta label="Submitted">{dateTime(t.createdAt)}</Meta>
          <Meta label="Last Updated">{dateTime(t.updatedAt)}</Meta>
        </div>
      )}
      <Meta label="Message">
        <div className="rounded-md border border-[var(--line)] bg-[var(--paper)] p-3 text-sm whitespace-pre-wrap">{t.message}</div>
      </Meta>
      {t.files.length > 0 && <Meta label="Attachments"><Files files={t.files} model={m} /></Meta>}
      {t.replies.length > 0 && (
        <Meta label={m.staff ? `Comments (${t.replies.length})` : "Comments"}>
          <div className="mt-1 space-y-3">
            {t.replies.map(reply => <Comment key={reply.id} model={m} ticket={t} reply={reply} />)}
          </div>
        </Meta>
      )}
      {m.user && <div>
        {!t.replies.length && <span className={styles.label}>Comments</span>}
        <CommentBox model={m} />
      </div>}
      {m.staff && <StatusControl model={m} ticket={t} />}
      {m.canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
          <button type="button" disabled={!!m.pending} className={styles.secondary} onClick={m.edit}>Edit Ticket</button>
          <button type="button" disabled={!!m.pending} className={styles.secondary + " text-[#dc2626]"} onClick={() => void m.status("closed")}>
            {m.pending === "status" ? "Closing..." : "Close Ticket"}
          </button>
        </div>
      )}
    </div>
  );
}
