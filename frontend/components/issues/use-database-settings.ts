"use client";

import { useState } from "react";
import { BOARD_STATE_CODES, BOARD_STATES_MAX, type BoardStateCode } from "@filestor/shared/boards";
import type { IssueDatabase, ReplaceTicketStates, TicketLayout, UpdateIssueDatabaseInput } from "@filestor/shared/issues";
import { useBoardDirectory } from "@/components/board/use-board-directory";
import { useIssueCommand, useIssues, useReadableDatabases } from "./use-issues";

export function useBoardPair(database: IssueDatabase) {
  const [selected, choose] = useState(database.pairedBoardId ?? "");
  const boards = useBoardDirectory();
  const databases = useReadableDatabases(true);
  const taken = new Set(databases.items.filter(d => d.id !== database.id).map(d => d.pairedBoardId));
  const options = boards.boards.filter(b => !taken.has(b.id));
  return {
    selected, choose, options, changed: selected !== (database.pairedBoardId ?? ""),
    unavailable: !!selected && !options.some(b => b.id === selected),
    failed: boards.status === "error" || databases.failed,
    loading: boards.status === "loading" || databases.loading,
    retry: () => { boards.retry(); databases.retry(); },
    more: boards.hasMore, loadMore: boards.loadMore, loadingMore: boards.loadingMore,
  };
}

export function useDatabaseSettings(database: IssueDatabase, close: () => void, deleted: () => void) {
  const { api } = useIssues();
  const { id } = database;
  const save = useIssueCommand((input: UpdateIssueDatabaseInput, key) => api.change(id, input, key), close);
  const archive = useIssueCommand((current: IssueDatabase, key) =>
    api.archiveDatabase(id, !current.archivedAt, current.settingsRev, key), close);
  const remove = useIssueCommand((revision: string, key) => api.deleteDatabase(id, revision, key), deleted);
  return { save, archive, remove, busy: save.busy || archive.busy || remove.busy };
}

export function useWorkflow(db: string, layout: TicketLayout, close: () => void) {
  const { api } = useIssues();
  const [initial] = useState(layout);
  const [states, setStates] = useState<ReplaceTicketStates["states"]>(() =>
    initial.states.map(({ id, name, category }) => ({ id, name, category })));
  const [defaults, setDefaults] = useState(initial.defaultStateIds);
  const [targets, setTargets] = useState<Record<string, string>>({});
  const save = useIssueCommand((input: ReplaceTicketStates, key) => api.states(db, input, key), close);
  const kept = states.flatMap((state) => state.id ? [{ ...state, id: state.id }] : []);
  const removed = initial.states.filter((state) => !kept.some((s) => s.id === state.id)).map((state) => ({
    ...state, moveTo: kept.find((s) => s.id === targets[state.id])?.id ?? "",
  }));
  const invalid = BOARD_STATE_CODES.some((category) => !states.some((s) => s.category === category))
    || removed.some((r) => !r.moveTo) || !kept.length && !!removed.length;
  return {
    states, kept, removed, defaults, save, invalid, full: states.length >= BOARD_STATES_MAX,
    add: (category: BoardStateCode) => setStates([...states, { name: "", category }]),
    rename: (index: number, name: string) => setStates(states.map((s, i) => i === index ? { ...s, name } : s)),
    move: (index: number, offset: number) => {
      const next = [...states];
      next.splice(index + offset, 0, ...next.splice(index, 1));
      setStates(next);
    },
    remove: (index: number) => setStates(states.filter((_, i) => i !== index)),
    toggle: (id: string) => setDefaults(defaults.includes(id) ? defaults.filter((v) => v !== id) : [...defaults, id]),
    target: (id: string, moveTo: string) => setTargets({ ...targets, [id]: moveTo }),
    submit: () => save.submit({
      states, expectedRev: initial.rev, removals: removed.map(({ id, moveTo }) => ({ id, moveTo })),
      defaultStateIds: defaults.filter((id) => kept.some((state) => state.id === id)),
    }),
  };
}
