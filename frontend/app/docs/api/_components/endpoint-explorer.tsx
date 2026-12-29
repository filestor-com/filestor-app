"use client";

import { useCallback, useEffect, useState } from "react";
import type { ApiEndpoint } from "@/app/docs/api/_reference/types";

/** What the explorer needs to filter an endpoint; its card is rendered on the server. */
export type SearchableEndpoint = Pick<ApiEndpoint, "id" | "method" | "path" | "title" | "summary" | "scopes">;

export interface ExplorerGroup<E extends SearchableEndpoint = SearchableEndpoint> {
  id: string;
  title: string;
  endpoints: E[];
}

/** The groups and endpoints a search and group filter leave, in page order; empty groups drop out. */
export function filterEndpoints<E extends SearchableEndpoint, G extends ExplorerGroup<E>>(groups: G[], query: string, groupId: string | null): G[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matches = (endpoint: E) => {
    const text = `${endpoint.method} ${endpoint.path} ${endpoint.title} ${endpoint.summary} ${endpoint.scopes.join(" ")}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return groups
    .filter((group) => groupId === null || group.id === groupId)
    .map((group) => ({ ...group, endpoints: group.endpoints.filter(matches) }))
    .filter((group) => group.endpoints.length > 0);
}

const operations = (count: number) => `${count} ${count === 1 ? "operation" : "operations"}`;

/** Opens the card a URL's `#endpoint-id` names (on load and on hash change), so links into the reference
 *  land on an open card. `clearFilters` must be stable. */
function useOpenLinkedCard(endpointIds: Set<string>, clearFilters: () => void) {
  useEffect(() => {
    const openFromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (!endpointIds.has(id)) return;
      clearFilters();
      // After the filters clear, the card is in the DOM.
      window.requestAnimationFrame(() => {
        const card = document.getElementById(id);
        if (!(card instanceof HTMLDetailsElement)) return;
        card.open = true;
        card.scrollIntoView({ block: "start" });
      });
    };
    openFromHash();
    window.addEventListener("hashchange", openFromHash);
    return () => window.removeEventListener("hashchange", openFromHash);
  }, [endpointIds, clearFilters]);
}

/** An area's endpoints as collapsible cards with a search box and group buttons, as on PostGrip's API reference
 *  (docs/design/apidoc-3-docs-frame-and-cards.md, PR 2). The server renders each card and group intro; this
 *  view only filters them (local view state over static data) and opens linked cards. */
export function EndpointExplorer({
  groups,
  intros,
  cards,
}: {
  groups: ExplorerGroup[];
  intros: Record<string, React.ReactNode>;
  cards: Record<string, React.ReactNode>;
}) {
  const [query, setQuery] = useState("");
  const [groupId, setGroupId] = useState<string | null>(null);
  const [endpointIds] = useState(() => new Set(groups.flatMap((group) => group.endpoints.map((endpoint) => endpoint.id))));
  const clearFilters = useCallback(() => {
    setQuery("");
    setGroupId(null);
  }, []);
  useOpenLinkedCard(endpointIds, clearFilters);

  const shown = filterEndpoints(groups, query, groupId);
  const chip = (active: boolean) =>
    `rounded-full border px-3 py-1 text-sm font-medium transition-colors ${
      active ? "border-accent bg-accent-soft text-accent" : "border-border-subtle text-text-secondary hover:border-border hover:text-text-primary"
    }`;

  return (
    <section aria-label="Endpoints" className="mt-8">
      <div className="flex flex-col gap-3">
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search endpoints"
          aria-label="Search endpoints"
          className="w-full rounded-lg border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-accent focus:outline-none"
        />
        <div role="group" aria-label="Endpoint groups" className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={groupId === null} onClick={() => setGroupId(null)} className={chip(groupId === null)}>
            All ({endpointIds.size})
          </button>
          {groups.map((group) => (
            <button
              key={group.id}
              type="button"
              aria-pressed={groupId === group.id}
              onClick={() => setGroupId(groupId === group.id ? null : group.id)}
              className={chip(groupId === group.id)}
            >
              {group.title} ({group.endpoints.length})
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 && <p className="mt-8 text-base text-text-secondary">No endpoints match your search.</p>}
      {shown.map((group) => {
        const count = groups.find((candidate) => candidate.id === group.id)!.endpoints.length;
        return (
          <div key={group.id}>
            <h2 id={group.id} className="mt-12 flex scroll-mt-28 items-baseline justify-between gap-4 border-b border-border-subtle pb-3 text-2xl font-semibold tracking-tight text-text-primary">
              {group.title}
              <span className="shrink-0 text-sm font-medium text-text-muted">{operations(count)}</span>
            </h2>
            {intros[group.id]}
            <div className="mt-4 space-y-3">
              {group.endpoints.map((endpoint) => <div key={endpoint.id}>{cards[endpoint.id]}</div>)}
            </div>
          </div>
        );
      })}
    </section>
  );
}
