import { useEffect, useState } from "react";
import type { AdminUserFilter, AdminUserPage } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";

type Query = { filter: AdminUserFilter; page: number };
type State = { status: "loading" | "error" } | { status: "ready"; data: AdminUserPage };

export function useUserList() {
  const { listUsers } = useAdminActions();
  const [query, setQuery] = useState<Query>({ filter: "total", page: 1 });
  const [state, setState] = useState<State>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void listUsers(query.filter, query.page, signal).then(
      (data) => { if (!signal.aborted) setState({ status: "ready", data }); },
      () => { if (!signal.aborted) setState({ status: "error" }); },
    );
    return () => controller.abort();
  }, [query, listUsers]);

  function load(next: Query) {
    setState({ status: "loading" });
    setQuery(next);
  }

  return {
    state,
    ...query,
    selectFilter: (filter: AdminUserFilter) => load({ filter, page: 1 }),
    retry: () => load({ ...query }),
    previous: () => load({ ...query, page: query.page - 1 }),
    next: () => load({ ...query, page: query.page + 1 }),
    canGoBack: query.page > 1 && state.status !== "loading",
    canGoForward: state.status === "ready" && state.data.hasMore,
  };
}
