"use client";

import { useRef, useState } from "react";

/** A dark code block with a Copy button, as on PostGrip's docs. */
export function CodeBlock({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ref.current?.textContent ?? "");
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard access can be refused; the text stays selectable.
    }
  };
  // The Copy button sits in a bar above the code, not over it, so a long line scrolled sideways never
  // passes under it (docs/design/apidoc-3-docs-frame-and-cards.md, PR 3).
  return (
    <div className="my-5 overflow-hidden rounded-xl bg-slate-950">
      <div className="flex justify-end border-b border-slate-800 px-3 py-2">
        <button
          type="button"
          onClick={copy}
          className="rounded-md border border-slate-600 bg-slate-800 px-2.5 py-1 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre ref={ref} className="overflow-x-auto whitespace-pre p-4 text-sm leading-7 text-slate-100">
        {children}
      </pre>
    </div>
  );
}
