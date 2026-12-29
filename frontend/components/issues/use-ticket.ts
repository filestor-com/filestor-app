"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { EditTicketInput, Ticket, TicketField, TicketFields } from "@filestor/shared/issues";
import { useDatabase, useDraftRead, useIssueCommand, useIssues } from "./use-issues";

export function useTicket(db: string, id: string) {
  const database = useDatabase(db, true);
  const { prefix, api, ready } = useIssues();
  const client = useQueryClient();
  const key = [...prefix, db, "ticket", id];
  const result = useQuery({
    queryKey: key, queryFn: ({ signal }) => api.ticket(db, id, signal), enabled: ready, retry: false,
    refetchOnWindowFocus: true,
  });
  const read = useDraftRead(result);
  const failed = read.failed || database.failed;
  const ticket = failed ? undefined : result.data;
  const archive = useIssueCommand((row: Ticket, requestKey) =>
    api.archive(db, id, !row.archivedAt, row.revisions.archive, requestKey),
    (latest) => client.setQueryData(key, latest));
  return {
    ticket, archive, layout: database.layout, database: database.database, failed, stale: read.stale || database.stale,
    canArchive: database.writable, editable: database.writable && !ticket?.archivedAt,
    unavailable: !!ticket?.assigneeMemberId && !ticket.assigneeEffective,
    retry: () => { database.retry(); void result.refetch(); },
  };
}

// Only touched fields are pinned to their original revision. Unrelated
// changes flow through while the editor is open.
export function useTicketDraft(ticket: Ticket, close: () => void) {
  const { prefix, api } = useIssues();
  const client = useQueryClient();
  const [draft, setDraft] = useState<EditTicketInput>({ fields: {}, expected: {} });
  const [labels, setLabels] = useState<string | null>(null);
  const { databaseId: db, id } = ticket;
  const save = useIssueCommand((input: EditTicketInput, key) => api.edit(db, id, input, key), (latest) => {
    client.setQueryData([...prefix, db, "ticket", id], latest);
    close();
  });
  const touched = Object.keys(draft.fields) as TicketField[];
  const conflicts = touched.filter((field) => draft.expected[field] !== ticket.revisions[field]);
  function update<K extends TicketField>(field: K, value: TicketFields[K]) {
    setDraft((previous) => {
      const fields = { ...previous.fields };
      const expected = { ...previous.expected };
      if (JSON.stringify(value) === JSON.stringify(ticket[field])) {
        delete fields[field];
        delete expected[field];
      } else {
        fields[field] = value;
        expected[field] ??= ticket.revisions[field];
      }
      return { fields, expected };
    });
  }
  return {
    values: { ...ticket, ...draft.fields }, labels: labels ?? ticket.labels.join(", "), update,
    changeLabels: (text: string) => {
      setLabels(text);
      update("labels", text.split(",").map((s) => s.trim()).filter(Boolean));
    },
    save, changed: touched.length > 0, conflicts, submit: () => save.submit(draft),
    retain: (field: TicketField) => {
      setDraft((current) => ({ ...current, expected: { ...current.expected, [field]: ticket.revisions[field] } }));
      save.dismissError();
    },
    discard: (field: TicketField) => {
      if (field === "labels") setLabels(null);
      update(field, ticket[field]);
      save.dismissError();
    },
  };
}
