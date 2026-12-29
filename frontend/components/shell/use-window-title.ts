"use client";

import { useLayoutEffect } from "react";

/** Next can reapply root metadata after navigation. Keep the workspace title
 *  only while its shell is mounted, including across query-only navigation. */
export function useWindowTitle(title: string): void {
  useLayoutEffect(() => {
    // document.title normalizes whitespace when read. Compare the raw text
    // so a workspace name with repeated spaces cannot retrigger the observer.
    const ownsTitle = () => document.head.querySelector("title")?.textContent === title;
    const applyTitle = () => {
      if (!ownsTitle()) document.title = title;
    };
    applyTitle();
    const observer = new MutationObserver(applyTitle);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      if (ownsTitle()) document.title = "Filestor";
    };
  }, [title]);
}
