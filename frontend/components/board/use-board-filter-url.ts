"use client";

import { useCallback, useMemo, useReducer, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { BoardDefaultView } from "@filestor/shared/boards";
import { defaultViewFilters, linkFilters, sameView } from "@/lib/board/default-view";
import {
  DEFAULT_BOARD_FILTERS, boardFiltersSearch, boardViewSearch, defaultViewSearch, namesView, parseBoardFilters, type BoardListFilters,
} from "@/lib/board/filters";

interface Requested {
  /** The URL search when the first unsettled request was made. */
  base: string;
  /** Searches requested but not yet reflected in the URL, oldest first. */
  entries: string[];
}

/** The requests still ahead of the URL: those after the one it reached, all
 *  of them while it is still the base, none after outside navigation. */
function settle(requested: Requested | null, search: string): Requested | null {
  if (!requested) return null;
  const reached = requested.entries.indexOf(search);
  if (reached >= 0) {
    const rest = requested.entries.slice(reached + 1);
    return rest.length ? { base: search, entries: rest } : null;
  }
  return search === requested.base ? requested : null;
}

export interface BoardFilterUrl {
  params: URLSearchParams;
  /** The filters shown: the link's, or the board's default view with the
   *  link's search when the link names no view. */
  filters: BoardListFilters;
  /** True while the link names no view and the default isn't known yet:
   *  nothing should be read with `filters` until it is. */
  viewPending: boolean;
  /** Whether the view shown differs from the board's default (search aside). */
  differsFromDefault: boolean;
  /** Shows `next`. A change to the view writes the whole view into the
   *  link; a search alone on the default view keeps it the default. */
  setFilters: (next: BoardListFilters) => void;
  /** Reset to default: removes the view from the link, keeping search. */
  resetToDefault: () => void;
  updateParams: (update: (params: URLSearchParams) => void) => void;
}

function replaceAll(params: URLSearchParams, search: string): void {
  for (const key of [...params.keys()]) params.delete(key);
  new URLSearchParams(search).forEach((value, key) => params.append(key, value));
}

/**
 * The Board page's URL state (filters and layout; docs/design/
 * board-native-ui.md § Commands). `router.replace` lands asynchronously, so
 * a change made before the URL catches up (Clear filters, then a debounced
 * search) builds on the latest request rather than the stale URL, and shows
 * at once. Requests drop as the URL reaches them; any other URL is outside
 * navigation (back, a link) and wins.
 *
 * A link that names no view shows the board's default view
 * (docs/design/board-custom-states.md § Default view): `defaultView`, null
 * while it loads.
 */
export function useBoardFilterUrl(defaultView: BoardDefaultView | null): BoardFilterUrl {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const requested = useRef<Requested | null>(null);
  const [, rerender] = useReducer((n: number) => n + 1, 0);

  requested.current = settle(requested.current, search);
  const effective = requested.current?.entries.at(-1) ?? search;
  const params = useMemo(() => new URLSearchParams(effective), [effective]);
  const shown = useMemo(() => linkFilters(new URLSearchParams(effective), defaultView), [effective, defaultView]);
  const filters = useMemo(() => shown ?? { ...DEFAULT_BOARD_FILTERS, q: parseBoardFilters(new URLSearchParams(effective)).q }, [shown, effective]);
  const differsFromDefault = shown !== null && defaultView !== null && namesView(params) && !sameView(shown, defaultViewFilters(defaultView));

  const updateParams = useCallback((update: (params: URLSearchParams) => void) => {
    const current = settle(requested.current, search);
    const from = current?.entries.at(-1) ?? search;
    const next = new URLSearchParams(from);
    update(next);
    const target = next.toString();
    if (target === from) return;
    requested.current = { base: current?.base ?? search, entries: [...(current?.entries ?? []), target] };
    rerender();
    router.replace(`${pathname}${target ? `?${target}` : ""}`, { scroll: false });
  }, [pathname, router, search]);

  const setFilters = useCallback((next: BoardListFilters) => updateParams((params) => {
    // What the page showed (while the default loads, no filters).
    const current = linkFilters(params, defaultView) ?? DEFAULT_BOARD_FILTERS;
    // A search on the default view keeps it the default; any other change
    // names the whole view, so a shared link shows what its sender saw.
    const searchOnly = !namesView(params) && sameView(next, current);
    replaceAll(params, searchOnly ? boardFiltersSearch({ ...DEFAULT_BOARD_FILTERS, q: next.q }, params) : boardViewSearch(next, params));
  }), [defaultView, updateParams]);

  const resetToDefault = useCallback(() => updateParams((params) => replaceAll(params, defaultViewSearch(params))), [updateParams]);

  return { params, filters, viewPending: shown === null, differsFromDefault, setFilters, resetToDefault, updateParams };
}
