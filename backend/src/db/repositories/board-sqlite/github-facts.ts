// GitHub binding facts for the board-file adapters (S1j-1,
// docs/design/board-storage-sqlite-r2.md sections 15.4 and 15.7). A
// binding's row stays in Postgres; the adapters receive what they need of
// it in one batch per board. A pull request whose binding is unknown is
// withheld, as one whose binding lost access: it fails closed.
import type { GitHubBindingRecord } from "../../../services/board-github-ports";

export interface BoardGitHubBindingFact {
  repositoryId: number;
  status: GitHubBindingRecord["status"];
  mode: GitHubBindingRecord["mode"];
  /** G3d: the binding lost access, so its pull requests are withheld. */
  quarantined: boolean;
}

/** Postgres facts the board file cannot answer. */
export interface BoardGitHubFacts {
  /** Every binding of the board, by ID, in any status. */
  bindings(organizationId: string, boardId: string): Promise<ReadonlyMap<string, BoardGitHubBindingFact>>;
}

/** The bindings whose pull requests may be shown, as a JSON array for `json_each`. */
export function visibleBindingsParam(bindings: ReadonlyMap<string, BoardGitHubBindingFact>): string {
  return JSON.stringify([...bindings].filter(([, b]) => !b.quarantined).map(([id]) => id));
}

/** This binding's pull requests may be shown. */
export function visibleBinding(bindings: ReadonlyMap<string, BoardGitHubBindingFact>, bindingId: string): boolean {
  const binding = bindings.get(bindingId);
  return binding !== undefined && !binding.quarantined;
}

/** A binding that still holds its repository slot on the board. */
export const isLive = (binding: BoardGitHubBindingFact | undefined): boolean =>
  binding !== undefined && binding.status !== "unlinked" && binding.status !== "removing";
