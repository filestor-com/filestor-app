import { Button } from "@/components/ui/button";
import type { IdempotentCommand } from "@/components/board/use-idempotent-command";

export const field = "min-h-9 min-w-0 max-w-full rounded-md border border-border bg-bg-primary px-3 py-1.5 text-control text-text-primary focus-visible:outline-accent";
export const panel = "space-y-3 rounded-lg border border-border p-4";
export { issueDirectoryHref, issueHref } from "./location";

export function ReadFailure({ retry }: { retry: () => void }) {
  return <p role="alert">Couldn’t load issues. <Button onClick={retry}>Retry</Button></p>;
}

export function Feedback<I>({ command }: { command: IdempotentCommand<I> }) {
  if (command.status === "idle") return null;
  if (command.status === "failed") return <p role="alert" className="text-danger">
    {command.error instanceof Error ? command.error.message : "Couldn’t save changes."}
  </p>;
  if (command.status === "unknown") return <p role="alert">Save unconfirmed. <Button type="button" onClick={command.checkAgain}>Check again</Button></p>;
  return <p role="status">{command.status === "checking" ? "Checking save…" : "Saving…"}</p>;
}
