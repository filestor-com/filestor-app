import { useEffect, useMemo, useRef, useState } from "react";
import {
  activeTicket, type SupportFile, type SupportFilter, type SupportLookup,
  type SupportPage, type SupportSummary, type SupportStatus, type SupportTicket,
} from "@filestor/shared/contracts";
import { useSupportActions } from "@/lib/hooks";
import { useTicketDrafts } from "./use-ticket-drafts";

export type Contact = { id: string; email: string; name: string };
type Screen = "list" | "new" | "edit";

function failure(error: unknown) {
  const status = (error as { status?: number })?.status;
  if (status === 401 || status === 403) return "Your access changed. Reload the page to continue.";
  if (status === 404) return "Ticket unavailable. Check your case number, email and access token.";
  if (status === 413) return "The upload is too large. Try fewer or smaller files.";
  if (status === 429) return "Too many requests. Please wait a few minutes and try again.";
  if (status === 422) return "Check the form fields and file sizes, then try again.";
  if ((status === 400 || status === 409) && error instanceof Error) return error.message;
  return "Couldn’t reach support. Please try again.";
}

type Action = "submit" | "post" | "status" | "download" | "lookup";
const emptyLookup = { number: "", email: "", token: "" };
const emptyCounts = { open: 0, "in-progress": 0, resolved: 0, closed: 0 };

export function useSupport(user: Contact | null, staff: boolean) {
  const api = useSupportActions();
  const userId = user?.id;
  const scope = useMemo(() => userId ? { userId, staff } : null, [userId, staff]);
  const [screen, setScreen] = useState<Screen>("list");
  const [filter, setFilter] = useState<SupportFilter>(staff ? "all" : "active");
  const [page, setPage] = useState(1);
  const [list, setList] = useState<SupportPage>();
  const [totals, setTotals] = useState(emptyCounts);
  const [expanded, setExpanded] = useState<number>();
  const [ticket, setTicket] = useState<SupportTicket>();
  const [lookup, setLookup] = useState(emptyLookup);
  const [access, setAccess] = useState<SupportLookup | null>(null);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Action>();
  const write = useRef<AbortController | null>(null);
  const [detailError, setDetailError] = useState("");
  const initial = useRef(true);
  const drafts = useTicketDrafts();
  const form = drafts.form(screen === "edit" ? ticket?.files.length ?? 0 : 0);
  const comment = drafts.comment(expanded ?? 0);
  const refresh = () => setRevision(r => r + 1);

  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => {
    if (!scope || screen !== "list") return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      if (!scope) return;
      try {
        const results = await api.list(scope, filter, "", page, signal);
        if (signal.aborted) return;
        setList(results);
        setTotals(results.counts);
        if (initial.current) {
          initial.current = false;
          const requested = Number(new URLSearchParams(window.location.search).get("caseNumber"));
          if (Number.isSafeInteger(requested) && requested > 0) setExpanded(requested);
        }
        if (!signal.aborted) setReadError("");
      } catch (e) {
        if (signal.aborted) return;
        setReadError(failure(e));
        if ([401, 403, 404].includes((e as { status?: number })?.status ?? 0)) {
          setList(undefined);
          setTotals(emptyCounts);
          setTicket(undefined);
          setExpanded(undefined);
        }
        return;
      }
      if (!signal.aborted) timer = setTimeout(read, 30_000);
    }
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, scope, screen, filter, page, revision]);

  useEffect(() => {
    if (!scope || !expanded || screen !== "list") return;
    const controller = new AbortController();
    const { signal } = controller;
    const number = expanded;
    const identity = scope;
    let timer: ReturnType<typeof setTimeout>;
    async function read() {
      try {
        const detail = await api.read(identity, number, signal);
        if (signal.aborted) return;
        setDetailError("");
        setTicket(detail);
        if (!staff) {
          const target = activeTicket(detail.status) ? "active" : "done";
          if (target !== filter) {
            setPage(1);
            setFilter(target);
            setList(undefined);
          }
        }
        timer = setTimeout(read, 30_000);
      } catch (e) {
        if (signal.aborted) return;
        setDetailError(failure(e));
        if ([401, 403, 404].includes((e as { status?: number })?.status ?? 0)) setTicket(undefined);
      }
    }
    setDetailError("");
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [api, scope, staff, screen, expanded, filter, revision]);

  async function command(action: Action, run: (signal: AbortSignal) => Promise<void>) {
    if (write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setPending(action);
    setError("");
    try {
      await run(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setError(failure(e));
    } finally {
      write.current = null;
      if (!controller.signal.aborted) setPending(undefined);
    }
  }

  function navigate(next: Screen) {
    form.clear();
    setDetailError("");
    setError("");
    setReadError("");
    setScreen(next);
  }

  function toggle(number: number) {
    setDetailError("");
    setError("");
    setExpanded(number === expanded ? undefined : number);
    if (scope && number !== ticket?.number) setTicket(undefined);
  }

  function browse(next: SupportFilter, index = 1) {
    if (filter === next && page === index) return;
    setFilter(next);
    setPage(index);
    setDetailError("");
    setError("");
    setReadError("");
    if (scope) {
      setExpanded(undefined);
      setTicket(undefined);
      setList(undefined);
    }
  }

  async function track(credentials: SupportLookup, signal: AbortSignal) {
    setTicket(undefined);
    setExpanded(undefined);
    setAccess(null);
    const result = await api.lookup(credentials, signal);
    if (signal.aborted) return;
    setAccess(credentials);
    setFilter(activeTicket(result.status) ? "active" : "done");
    setTicket(result);
    setExpanded(result.number);
  }

  function submit(body: FormData) {
    if (user) {
      body.delete("name");
      body.delete("email");
    }
    for (const file of form.files) body.append("files", file);
    return command("submit", async signal => {
      if (screen === "edit" && scope && ticket) {
        await api.edit(scope, ticket.number, body, signal);
        if (!signal.aborted) navigate("list");
        return;
      }
      const result = await api.create(scope, body, signal);
      if (signal.aborted) return;
      setNotice(result.emailed ? "" : "We couldn’t send a confirmation email. Save your ticket details.");
      navigate("list");
      if (scope) {
        setList(undefined);
        setFilter("active");
        setExpanded(undefined);
        setTicket(undefined);
        setPage(1);
      } else if (result.token) {
        const email = String(body.get("email")).trim();
        setLookup({ number: String(result.number), email, token: result.token });
        await track({ number: result.number, email, token: result.token }, signal);
      }
    });
  }

  function post() {
    if (!scope || !expanded || !comment.canPost) return;
    const body = new FormData();
    body.set("message", comment.message.trim());
    for (const file of comment.files) body.append("files", file);
    return command("post", async signal => {
      await api.reply(scope, expanded, body, signal);
      if (signal.aborted) return;
      comment.update({ files: [], message: "", error: "" });
      refresh();
    });
  }

  function status(next: SupportStatus) {
    if (!scope || !ticket) return;
    return command("status", async signal => {
      await api.status(scope, ticket.number, next, signal);
      if (signal.aborted) return;
      comment.update({ status: undefined });
      if (filter !== "all" && filter !== next) {
        setExpanded(undefined);
        setTicket(undefined);
      }
      refresh();
    });
  }

  function download(file: SupportFile) {
    if (!ticket) return;
    return command("download", async signal => {
      const blob = await api.download(scope, ticket.number, file.id, access, signal);
      if (signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
  }

  const guestFilter = ticket && activeTicket(ticket.status) ? "active" : "done";
  const counts = scope ? totals : { ...emptyCounts, ...(ticket && { [ticket.status]: 1 }) };
  const tabs = { active: counts.open + counts["in-progress"], done: counts.closed + counts.resolved };
  const tickets: SupportSummary[] = scope ? list?.tickets ?? [] : ticket && filter === guestFilter ? [ticket] : [];
  // A case-number link can target an older ticket outside the first page.
  const rows = scope && list && expanded && ticket?.number === expanded &&
    (filter === "all" || filter === guestFilter) && !tickets.some(t => t.number === expanded) ? [ticket, ...tickets] : tickets;
  const selectedStatus = comment.status ?? ticket?.status;
  return {
    staff, user, screen, filter, page, tickets: rows, ticket, pending, error, readError: readError || detailError, notice, refresh,
    counts, tabs, expanded, toggle, browse, form, comment, submit, post, status, download, selectedStatus,
    hasMore: list?.hasMore, hasTickets: Boolean(tabs.active + tabs.done),
    loading: scope ? !list && !readError : pending === "lookup" || pending === "submit",
    canEdit: !!user && !staff && !!ticket && activeTicket(ticket.status),
    lookup, setLookup,
    canLookup: Boolean(lookup.number.trim() && lookup.email.trim() && lookup.token.trim()),
    lookUp: () => {
      setNotice("");
      return command("lookup", signal => track({
        number: Number(lookup.number.trim()), email: lookup.email.trim(), token: lookup.token.trim(),
      }, signal));
    },
    create: () => navigate("new"), edit: () => navigate("edit"), cancel: () => navigate("list"),
  };
}

export type SupportModel = ReturnType<typeof useSupport>;
