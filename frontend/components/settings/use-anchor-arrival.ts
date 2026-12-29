"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Runs `reveal` when the page is reached through `#<anchor>` — a sidebar
 * link such as "Add storage volume" or "Invite members"
 * (docs/design/ui-refresh.md § 4.2) — and again whenever such a link is
 * followed while already there.
 *
 * - On arrival: once per mount, the first time `enabled` is true while the
 *   URL's hash is the anchor (a page that loads first reveals once it has).
 * - Following the link again only changes the hash, which the router does
 *   without a `hashchange`: a click on a link to the anchor reveals once that
 *   navigation has run — a plain primary click on a link that opens here,
 *   never a modified, non-primary or `target` click, which opens elsewhere. A hash typed into the address bar arrives as a
 *   `hashchange`.
 *
 * View behaviour (focus, scrolling, opening a dialog), so it has no data
 * access.
 */
export function useAnchorArrival(anchor: string, reveal: () => void, enabled: boolean): void {
  const latest = useRef(reveal);
  useLayoutEffect(() => { latest.current = reveal; });
  const arrived = useRef(false);

  useLayoutEffect(() => {
    if (!enabled) return;
    const run = () => latest.current();
    if (!arrived.current && window.location.hash === `#${anchor}`) {
      arrived.current = true;
      run();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onClick = (event: MouseEvent) => {
      // A modified or non-primary click opens the link in another tab or
      // window and leaves this one as it is, as the router does.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      // The router itself handles (and prevents) the click; follow it.
      if (!link) return;
      const target = link.getAttribute("target");
      if (target && target !== "_self") return;
      const href = link.getAttribute("href") ?? "";
      if (!href.endsWith(`#${anchor}`)) return;
      clearTimeout(timer);
      timer = setTimeout(run, 0);
    };
    const onHashChange = () => {
      if (window.location.hash === `#${anchor}`) run();
    };
    document.addEventListener("click", onClick);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", onClick);
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [anchor, enabled]);
}
