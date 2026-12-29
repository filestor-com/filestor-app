"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { Button, buttonClasses } from "@/components/ui/button";
import { ErrorBanner } from "@/components/ui/error-banner";
import { useAccountMenu } from "@/components/use-account-menu";
import { ACCOUNT_SETTINGS_PATH, type WorkspaceAccessModel } from "./use-workspace-access";

/**
 * What the shell shows instead of a page while the session has no usable
 * workspace (docs/design/fix-39-no-active-workspace.md): the user's only
 * workspace opening, a choice of workspaces, or word that the user is in
 * none, with Account settings (which need no workspace) and Log out.
 */
export function WorkspaceAccessScreen({ model }: { model: WorkspaceAccessModel }) {
  const { access, busy, target, failure } = model;
  const failed = failure && (
    <ErrorBanner>
      {failure.kind === "save"
        ? failure.message
        : `Couldn't open ${target ? `“${target}”` : "the workspace"}. Check your connection and try again.`}
    </ErrorBanner>
  );

  switch (access.kind) {
    case "open":
      return null;
    case "checking":
      return (
        <Frame>
          <p role="status" className="text-text-secondary">Loading…</p>
        </Frame>
      );
    case "unavailable":
      return (
        <Frame title="Couldn't load your workspaces">
          <p className="text-text-secondary">Check your connection and try again.</p>
          <Actions><Button variant="primary" onClick={model.retry}>Retry</Button><AccountSettings /><LogOut /></Actions>
        </Frame>
      );
    case "opening":
      return failed ? (
        <Frame title={`Couldn't open “${access.workspace.name}”`}>
          {failed}
          <Actions><Button variant="primary" onClick={model.retry} disabled={busy}>Retry</Button><AccountSettings /><LogOut /></Actions>
        </Frame>
      ) : (
        <Frame>
          <p role="status" className="text-text-secondary">Opening “{access.workspace.name}”…</p>
        </Frame>
      );
    case "choose":
      return (
        <Frame title="Choose a workspace">
          <p className="text-text-secondary">You're signed in without a workspace open. Choose one to continue.</p>
          {failed}
          <ul aria-label="Your workspaces" className="flex flex-col gap-2">
            {access.workspaces.map((workspace) => (
              <li key={workspace.id}>
                <Button className="w-full justify-start" disabled={busy} onClick={() => model.choose(workspace.id)}>
                  {workspace.name}
                </Button>
              </li>
            ))}
          </ul>
          {busy && target && <p role="status" className="text-text-secondary">Opening “{target}”…</p>}
          <Actions><AccountSettings /><LogOut /></Actions>
        </Frame>
      );
    case "none":
      return (
        <Frame title="You're not in a workspace">
          <p className="text-text-secondary">
            You're no longer a member of any workspace. Ask a workspace owner to invite you, then open the invitation from your email.
          </p>
          <Actions><AccountSettings /><LogOut /></Actions>
        </Frame>
      );
  }
}

function Frame({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <main className="flex h-dvh items-center justify-center bg-bg-primary px-4">
      <div className="flex w-full max-w-sm flex-col gap-4">
        {title && <h1 className="font-title text-title font-medium leading-tight tracking-tight text-text-primary">{title}</h1>}
        {children}
      </div>
    </main>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

function AccountSettings() {
  return <Link href={ACCOUNT_SETTINGS_PATH} className={buttonClasses()}>Account settings</Link>;
}

function LogOut() {
  const account = useAccountMenu();
  return (
    <>
      <Button variant="secondary" onClick={() => { void account.logOut(); }} disabled={account.signingOut}>
        {account.signingOut ? "Logging out…" : "Log out"}
      </Button>
      {account.logOutError && <ErrorBanner className="w-full">{account.logOutError}</ErrorBanner>}
    </>
  );
}
