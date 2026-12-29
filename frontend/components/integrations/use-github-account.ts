"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { GitHubAccount } from "@filestor/shared/board-github";
import { ApiError } from "@/lib/api-error";
import { useGitHubActions, useWorkspaceIdentity } from "@/lib/hooks";
import { cacheWriteTicket, identityTicket } from "@/lib/identity-epoch";
import { githubAccountKey, githubAccountsKey } from "./github-query-keys";
import { retryGitHubRead, useGitHubRepositories, type GitHubRepositoriesModel } from "./use-github-repositories";

export interface GitHubAccountDetailModel {
  readonly status: "loading" | "error" | "notFound" | "ready";
  readonly account: GitHubAccount | null;
  retry(): void;
  /** Check now: rereads the installation on GitHub. */
  checkNow(): void;
  readonly checking: boolean;
  readonly checkErrorCode: string | null;
  /** Removes the connection here; the app stays installed on GitHub. */
  disconnect(): void;
  readonly disconnecting: boolean;
  readonly disconnectErrorCode: string | null;
  readonly repositories: GitHubRepositoriesModel;
}

const errorCode = (error: unknown) => (error instanceof ApiError ? error.code ?? `HTTP_${error.status}` : "NETWORK");

/** One connected account (docs/design/board-github.md § Postgrip UI
 *  acceptance): General facts, Check now, Repositories and Disconnect. */
export function useGitHubAccount(accountId: string, options: { repositoriesEnabled: boolean; onDisconnected(): void }): GitHubAccountDetailModel {
  const identity = useWorkspaceIdentity();
  const github = useGitHubActions();
  const client = useQueryClient();
  const key = githubAccountKey(identity, accountId);
  const query = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => github.account(accountId, signal),
    enabled: identity.userId !== null,
    retry: retryGitHubRead,
  });
  const [checking, setChecking] = useState(false);
  const [checkErrorCode, setCheckErrorCode] = useState<string | null>(null);
  const [disconnecting, setDisconnecting] = useState(false);
  const [disconnectErrorCode, setDisconnectErrorCode] = useState<string | null>(null);
  // A completion that outlives this page or its identity does nothing more.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const repositories = useGitHubRepositories(query.data && query.data.status !== "removed" && query.data.status !== "suspended" ? accountId : null, options.repositoriesEnabled);
  const notFound = query.error instanceof ApiError && query.error.status === 404;
  return {
    status: query.data ? "ready" : notFound ? "notFound" : query.isError ? "error" : "loading",
    account: query.data ?? null,
    retry: () => { void query.refetch(); },
    checkNow: () => {
      if (checking) return;
      setChecking(true);
      setCheckErrorCode(null);
      const ticket = cacheWriteTicket();
      github.check(accountId).then((account) => {
        if (!ticket.current()) return;
        client.setQueryData(key, account);
        void client.invalidateQueries({ queryKey: githubAccountsKey(identity) });
        // Access may have changed with the installation.
        void client.invalidateQueries({ queryKey: [...key, "repositories"] });
      }, (error: unknown) => {
        if (ticket.current() && mounted.current) setCheckErrorCode(errorCode(error));
      }).finally(() => { if (mounted.current) setChecking(false); });
    },
    checking,
    checkErrorCode,
    disconnect: () => {
      if (disconnecting) return;
      setDisconnecting(true);
      setDisconnectErrorCode(null);
      const ticket = identityTicket();
      github.disconnect(accountId).then(() => {
        if (!ticket.current()) return;
        client.removeQueries({ queryKey: key });
        void client.invalidateQueries({ queryKey: githubAccountsKey(identity) });
        // Only the page that asked leaves for the list.
        if (mounted.current) options.onDisconnected();
      }, (error: unknown) => {
        if (!ticket.current() || !mounted.current) return;
        setDisconnecting(false);
        setDisconnectErrorCode(errorCode(error));
      });
    },
    disconnecting,
    disconnectErrorCode,
    repositories,
  };
}
