import { useEffect, useState } from "react";
import type { AdminUserCounts } from "@/lib/api";
import { useAdminActions } from "@/lib/hooks";

type State = { status: "loading" | "error" } | { status: "ready"; counts: AdminUserCounts };

export function useUserCounts() {
  const { userCounts } = useAdminActions();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void userCounts(signal).then(
      (counts) => { if (!signal.aborted) setState({ status: "ready", counts }); },
      () => { if (!signal.aborted) setState({ status: "error" }); },
    );
    return () => controller.abort();
  }, [attempt, userCounts]);

  function refresh() {
    setState({ status: "loading" });
    setAttempt((previous) => previous + 1);
  }

  return { state, refresh };
}
