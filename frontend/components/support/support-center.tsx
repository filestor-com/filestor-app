"use client";

import { FileText, Shield } from "lucide-react";
import { SUPPORT_STATUSES, type SupportStatus } from "@filestor/shared/contracts";
import { cx } from "@/components/ui/styles";
import { ErrorBox, Heading, tones } from "./support-display";
import { SupportForm } from "./support-form";
import { TicketList } from "./ticket-list";
import { useSupport, type Contact, type SupportModel } from "./use-support";
import styles from "./support.module.css";

function GuestLookup({ model: m }: { model: SupportModel }) {
  return (
    <section className={styles.section + " mb-5"}>
      <h2 className="mb-4 text-sm font-semibold">Track a Ticket</h2>
      <form onSubmit={event => { event.preventDefault(); void m.lookUp(); }}
        autoComplete="off" className="flex flex-col gap-3 sm:flex-row">
        <input type="text" inputMode="numeric" required pattern="[0-9]+" aria-label="Case number"
          placeholder="Ticket number (e.g. 1001)" value={m.lookup.number} className={styles.field + " sm:flex-1"}
          onChange={e => m.setLookup({ ...m.lookup, number: e.currentTarget.value })} />
        <input type="email" required aria-label="Email" placeholder="Email used to submit" value={m.lookup.email}
          className={styles.field + " sm:flex-1"} onChange={e => m.setLookup({ ...m.lookup, email: e.currentTarget.value })} />
        <input type="text" required aria-label="Access token" placeholder="Access token" value={m.lookup.token}
          spellCheck={false} autoCapitalize="none" className={styles.field + " sm:flex-1"}
          onChange={e => m.setLookup({ ...m.lookup, token: e.currentTarget.value })} />
        <button type="submit" className={styles.primary + " shrink-0"} disabled={!!m.pending || !m.canLookup}>
          {m.loading ? "Loading..." : "Look Up"}
        </button>
      </form>
    </section>
  );
}

function QueueHeader({ model: m }: { model: SupportModel }) {
  return <>
    <Heading icon={Shield} title="Support Tickets" subtitle="Customer-submitted support tickets" />
    <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {(Object.keys(SUPPORT_STATUSES) as SupportStatus[]).map(status => {
        const colors = tones[status];
        const selected = status === m.filter;
        return <button key={status} type="button" aria-pressed={selected} disabled={!!m.pending}
          onClick={() => m.browse(selected ? "all" : status)}
          className="rounded-xl border px-4 py-3 text-left transition-colors"
          style={{ color: colors.fg, borderColor: selected ? colors.fg : "var(--line)", background: selected ? colors.bg : "var(--paper)" }}>
          <div className="text-2xl font-bold">{m.counts[status]}</div>
          <div className="text-xs font-medium">{SUPPORT_STATUSES[status]}</div>
        </button>;
      })}
    </div>
  </>;
}

export function SupportCenter({ user, staff = false }: { user: Contact | null; staff?: boolean }) {
  const m = useSupport(user, staff);
  return (
    <div className={cx(styles.surface, "mx-auto w-full px-4 py-10 sm:px-6", staff ? "max-w-5xl" : "max-w-4xl")}>
      {m.screen !== "list" ? <SupportForm model={m} /> : <>
        {staff ? <QueueHeader model={m} /> : (
          <Heading icon={FileText} title="Support" subtitle="Track your support tickets and submit new requests">
            <button type="button" className={styles.primary + " shrink-0"} disabled={!!m.pending} onClick={m.create}>New Ticket</button>
          </Heading>
        )}
        {!user && <GuestLookup model={m} />}
        {m.notice && <p role="status" className="mb-5 text-sm">{m.notice}</p>}
        {m.error && <ErrorBox message={m.error} />}
        {m.readError && <ErrorBox message={m.readError} retry={m.refresh} />}
        <TicketList model={m} />
      </>}
    </div>
  );
}
