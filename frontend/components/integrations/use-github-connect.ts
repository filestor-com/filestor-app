"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { GitHubAccount, GitHubConnectErrorCode } from "@filestor/shared/board-github";
import { ApiError } from "@/lib/api-error";
import { useGitHubActions, useWorkspaceIdentity } from "@/lib/hooks";
import { identityTicket } from "@/lib/identity-epoch";
import { githubAccountKey, githubAccountsKey, githubFlowKey } from "./github-query-keys";
import { retryGitHubRead, useGitHubRepositories, type GitHubRepositoriesModel } from "./use-github-repositories";

export type GitHubConnectStep = "github" | "access" | "next";

/** What the return from GitHub resolved to, read from the server. */
export type GitHubReturnState =
  | { kind: "finishing" }
  | { kind: "connected" }
  | { kind: "requested" }
  | { kind: "canceled" }
  | { kind: "expired" }
  | { kind: "failed"; errorCode: GitHubConnectErrorCode | null }
  /** The status read failed; retrying reads again, never re-authorizes. */
  | { kind: "readError" };

export interface GitHubConnectModel {
  readonly open: boolean;
  readonly step: GitHubConnectStep;
  openWizard(): void;
  close(): void;
  back(): void;
  next(): void;
  /** Continue to GitHub: starts a server-bound flow, then leaves this page
   *  for GitHub in the same tab. */
  continueToGitHub(): void;
  readonly starting: boolean;
  readonly startErrorCode: string | null;
  /** The return from GitHub, while this page carries one. */
  readonly returning: GitHubReturnState | null;
  retryRead(): void;
  /** After a canceled, expired or failed return: back to step 1. */
  startAgain(): void;
  readonly account: GitHubAccount | null;
  readonly repositories: GitHubRepositoriesModel;
}

const FLOW_POLL_MS = 1_000;

/**
 * The connect wizard (docs/design/board-github.md § Postgrip UI acceptance):
 * GitHub → Repository access → Next steps. Continue to GitHub navigates the
 * same tab; the return page reads the flow's status once from the server
 * (no URL value is authority), retrying only the read. Connecting and Done
 * import nothing.
 */
export function useGitHubConnect(flowId: string | null, options: {
  /** The page drops the flow from its URL. */
  onFlowHandled(): void;
  navigate?: (url: string) => void;
}): GitHubConnectModel {
  const identity = useWorkspaceIdentity();
  const github = useGitHubActions();
  const client = useQueryClient();
  const navigate = options.navigate ?? ((url: string) => window.location.assign(url));
  const [dismissedFlow, setDismissedFlow] = useState<string | null>(null);
  const activeFlow = flowId && flowId !== dismissedFlow ? flowId : null;
  const [open, setOpen] = useState(activeFlow !== null);
  const [step, setStep] = useState<GitHubConnectStep>("github");
  const [starting, setStarting] = useState(false);
  const [startErrorCode, setStartErrorCode] = useState<string | null>(null);

  // A start that outlives this page or its identity never leaves for GitHub.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // A return from GitHub opens the wizard.
  useEffect(() => { if (activeFlow) setOpen(true); }, [activeFlow]);

  const flowQuery = useQuery({
    queryKey: githubFlowKey(identity, activeFlow ?? ""),
    queryFn: ({ signal }) => github.flow(activeFlow!, signal),
    enabled: activeFlow !== null && identity.userId !== null,
    retry: retryGitHubRead,
    // The callback finishes before redirecting; poll only if it hasn't yet.
    refetchInterval: (query) => (query.state.data?.status === "pending" || query.state.data?.status === "finishing" ? FLOW_POLL_MS : false),
    staleTime: Infinity,
  });
  const flow = flowQuery.data;
  const accountId = flow?.status === "completed" ? flow.accountId : null;
  const accountQuery = useQuery({
    queryKey: githubAccountKey(identity, accountId ?? ""),
    queryFn: ({ signal }) => github.account(accountId!, signal),
    enabled: accountId !== null,
    retry: retryGitHubRead,
  });

  // A completed return: the list gains the account, and step 2 opens.
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!accountId || announced.current === accountId) return;
    announced.current = accountId;
    void client.invalidateQueries({ queryKey: githubAccountsKey(identity) });
    setStep("access");
  }, [accountId, client, identity]);

  let returning: GitHubReturnState | null = null;
  if (activeFlow) {
    if (flowQuery.isError || accountQuery.isError) returning = { kind: "readError" };
    else if (!flow || flow.status === "pending" || flow.status === "finishing") returning = { kind: "finishing" };
    else if (flow.status === "completed") returning = accountQuery.data ? { kind: "connected" } : { kind: "finishing" };
    else if (flow.status === "failed") returning = { kind: "failed", errorCode: flow.errorCode };
    else returning = { kind: flow.status };
  }
  const account = returning?.kind === "connected" ? accountQuery.data ?? null : null;
  const repositories = useGitHubRepositories(account?.id ?? null, open && step === "access" && account !== null);

  const { onFlowHandled } = options;
  const forgetFlow = useCallback(() => {
    if (activeFlow) {
      setDismissedFlow(activeFlow);
      onFlowHandled();
    }
  }, [activeFlow, onFlowHandled]);

  return {
    open,
    step,
    openWizard: () => { setStep("github"); setStartErrorCode(null); setOpen(true); },
    close: () => { setOpen(false); forgetFlow(); },
    back: () => setStep((current) => (current === "next" ? "access" : "github")),
    next: () => setStep((current) => (current === "github" ? "access" : "next")),
    continueToGitHub: () => {
      if (starting) return;
      setStarting(true);
      setStartErrorCode(null);
      const ticket = identityTicket();
      github.connect({ returnTo: "settings" }).then(
        // The page is left; `starting` stays on until it is.
        (start) => {
          if (ticket.current() && mounted.current) navigate(start.authorizeUrl);
          else if (mounted.current) setStarting(false);
        },
        (error: unknown) => {
          if (!mounted.current) return;
          setStarting(false);
          setStartErrorCode(error instanceof ApiError ? error.code ?? "UNKNOWN" : "NETWORK");
        },
      );
    },
    starting,
    startErrorCode,
    returning,
    retryRead: () => {
      if (flowQuery.isError) void flowQuery.refetch();
      if (accountQuery.isError) void accountQuery.refetch();
    },
    startAgain: () => { forgetFlow(); setStep("github"); setStartErrorCode(null); setOpen(true); },
    account,
    repositories,
  };
}
