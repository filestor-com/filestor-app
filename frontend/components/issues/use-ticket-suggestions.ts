"use client";

import { useState } from "react";
import { TICKET_PAGE_MAX, type AcceptSuggestions, type TicketProposal } from "@filestor/shared/issues";
import { useIssueCommand, useIssues } from "./use-issues";

export function usePropose(db: string, ticket: string) {
  const { api } = useIssues();
  const [text, setText] = useState("");
  const titles = text.split("\n").map((t) => t.trim()).filter(Boolean);
  const command = useIssueCommand((names: string[], key) => api.propose(db, ticket, names, key), () => setText(""));
  return {
    text, setText, command, submit: () => command.submit(titles),
    valid: titles.length > 0 && titles.length <= TICKET_PAGE_MAX,
  };
}

export function useReview(db: string, ticket: string, proposal: TicketProposal) {
  const { api } = useIssues();
  const [selected, setSelected] = useState<string[]>([]);
  const remaining = proposal.items.filter((item) => !item.childId);
  const ids = remaining.filter((item) => selected.includes(item.id)).map((item) => item.id);
  const command = useIssueCommand((input: AcceptSuggestions, key) => api.accept(db, ticket, proposal.id, input, key),
    () => setSelected([]));
  return {
    remaining: remaining.length, ids, command,
    toggle: (id: string) => setSelected(ids.includes(id) ? ids.filter((s) => s !== id) : [...ids, id]),
    accept: () => command.submit({ expectedRev: proposal.rev, suggestionIds: ids }),
  };
}
