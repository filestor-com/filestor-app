import { ChevronDown, FileText, Meh, Paperclip } from "lucide-react";
import { activeTicket, SUPPORT_STATUSES, type SupportSummary } from "@filestor/shared/contracts";
import { cx } from "@/components/ui/styles";
import { Badge, categories, dateTime, relativeDate } from "./support-display";
import { SupportThread } from "./support-thread";
import type { SupportModel } from "./use-support";
import styles from "./support.module.css";

function CustomerRow({ ticket: t }: { ticket: SupportSummary }) {
  return <>
    <span className={cx("mt-1.5 inline-block size-3 shrink-0 rounded-full", activeTicket(t.status) ? "bg-[#3b82f6]" : "bg-[#8b5cf6]")} />
    <span className="min-w-0 flex-1">
      <span className="text-sm font-semibold">{t.subject}</span>
      <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--muted)]">
        <span className="font-mono">{t.number}</span>
        <span>opened {relativeDate(t.createdAt)}</span>
        {t.attachmentCount > 0 && <span className="inline-flex items-center gap-0.5">
          <Paperclip size={12} aria-hidden /> {t.attachmentCount}
        </span>}
      </span>
    </span>
    <span className="mt-0.5 flex flex-wrap items-center gap-2 max-sm:ml-6 max-sm:w-full">
      <Badge status={t.status}>{categories[t.category]}</Badge>
      <Badge status={t.status}>{SUPPORT_STATUSES[t.status]}</Badge>
    </span>
  </>;
}

function OperatorRow({ ticket: t, expanded }: { ticket: SupportSummary; expanded: boolean }) {
  return <>
    <Badge wide status={t.status}>{SUPPORT_STATUSES[t.status]}</Badge>
    <span className="shrink-0 font-mono text-xs text-[var(--muted)]">{t.number}</span>
    <span className="min-w-0 flex-1 truncate text-sm font-medium max-sm:order-3 max-sm:basis-full max-sm:whitespace-normal">{t.subject}</span>
    <span className="shrink-0 text-xs text-[var(--muted)] max-sm:order-4">{categories[t.category]}</span>
    <span className="shrink-0 text-xs text-[var(--muted)] max-sm:order-5">{dateTime(t.createdAt)}</span>
    <ChevronDown size={16} aria-hidden className={cx("ml-auto shrink-0 text-[var(--muted)] transition-transform", expanded && "rotate-180")} />
  </>;
}

function Empty({ model: m }: { model: SupportModel }) {
  if (m.staff || m.hasTickets) {
    const name = m.filter === "active" ? "open" : m.filter === "done" ? "closed" : m.filter;
    return <p className="py-12 text-center text-sm text-[var(--muted)]">
      {name === "all" ? "No support tickets yet." : `No ${name} tickets.`}
    </p>;
  }
  const Icon = m.user ? Meh : FileText;
  return (
    <div className="py-12 text-center">
      <Icon size={40} aria-hidden strokeWidth={1.5} className="mx-auto mb-3 text-[var(--muted)]" />
      <p className="text-sm font-medium">{m.user ? "No tickets yet" : "Track your ticket"}</p>
      <p className="mt-1 text-xs text-[var(--muted)]">
        {m.user ? "You haven't submitted any support requests." : "Enter your case number above, or create a new ticket."}
      </p>
      {m.user && <button className={styles.primary + " mt-4"} onClick={m.create}>Create your first ticket</button>}
    </div>
  );
}

export function TicketList({ model: m }: { model: SupportModel }) {
  return (
    <section className={styles.section} aria-label="Tickets">
      {!m.staff && m.hasTickets && (
        <div className="-mx-4 -mt-2 mb-4 flex items-center gap-1 border-b border-[var(--line)] px-4 sm:-mx-6 sm:px-6">
          {(["active", "done"] as const).map(filter => (
            <button key={filter} className={styles.tab} aria-pressed={m.filter === filter}
              aria-label={`${filter === "active" ? "Open" : "Closed"} ${m.tabs[filter]}`} disabled={!!m.pending}
              onClick={() => m.browse(filter)}>
              {filter === "active" ? "Open" : "Closed"}
              <span className="ml-1.5 text-xs text-[var(--muted)]">{m.tabs[filter]}</span>
            </button>
          ))}
        </div>
      )}
      {m.loading && <div role="status" className="flex min-h-[200px] items-center justify-center text-sm text-[var(--muted)]">Loading tickets...</div>}
      {!m.loading && !m.error && !m.readError && !m.tickets.length && <Empty model={m} />}
      <div className="divide-y divide-[var(--line)]">
        {m.tickets.map(ticket => {
          const expanded = m.expanded === ticket.number;
          return (
            <div key={ticket.number}>
              <button type="button" aria-expanded={expanded} onClick={() => m.toggle(ticket.number)} disabled={!!m.pending}
                className={cx("flex w-full flex-wrap gap-3 rounded-md px-1 py-3 text-left transition-colors hover:bg-gray-50/50",
                  m.staff ? "items-center" : "items-start")}>
                {m.staff ? <OperatorRow ticket={ticket} expanded={expanded} /> : <CustomerRow ticket={ticket} />}
              </button>
              {expanded && (m.ticket?.number === ticket.number
                ? <SupportThread model={m} ticket={m.ticket} />
                : !m.readError && <p role="status" className="p-4 text-sm">Loading ticket...</p>)}
            </div>
          );
        })}
      </div>
      {(m.page > 1 || m.hasMore) && <div className="mt-4 flex items-center justify-between text-sm">
        <button className={styles.secondary} disabled={!!m.pending || m.page === 1} onClick={() => m.browse(m.filter, m.page - 1)}>Previous</button>
        Page {m.page}
        <button className={styles.secondary} disabled={!!m.pending || !m.hasMore} onClick={() => m.browse(m.filter, m.page + 1)}>Next</button>
      </div>}
    </section>
  );
}
