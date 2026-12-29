"use client";

import { useEffect, useId, useRef, useState } from "react";
import { AppWindow, ArrowUpRight, ChevronDown, CodeXml } from "lucide-react";
import { filestorAppUrl, marketingRepositories } from "@/lib/marketing-repositories";

export function MarketingRepositories() {
  const [open, setOpen] = useState(false);
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const focusOnOpen = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (focusOnOpen.current) {
      firstLink.current?.focus();
      focusOnOpen.current = false;
    }
    function dismiss(event: Event) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div
      className="relative"
      ref={container}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          trigger.current?.focus();
        }
      }}
    >
      <button
        type="button"
        ref={trigger}
        aria-label="GitHub repositories"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowDown") return;
          event.preventDefault();
          if (open) firstLink.current?.focus();
          else {
            focusOnOpen.current = true;
            setOpen(true);
          }
        }}
        className="flex h-10 items-center gap-1 rounded-md px-1.5 text-text-primary hover:bg-bg-hover aria-expanded:bg-bg-hover"
      >
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
        </svg>
        <ChevronDown size={16} aria-hidden="true" />
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute right-0 top-full mt-1 w-60 max-w-[calc(100vw-9rem)] rounded-xl border border-border bg-bg-primary p-1.5 shadow-lg"
      >
        <p className="px-3 py-2 text-xs font-medium text-text-muted">GitHub repositories</p>
        {marketingRepositories.map(({ label, href }, index) => {
          const Icon = href === filestorAppUrl ? AppWindow : CodeXml;
          return (
            <a
              key={href}
              ref={index === 0 ? firstLink : undefined}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus();
              }}
              className="flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium hover:bg-bg-hover focus-visible:bg-bg-hover"
            >
              <Icon size={18} aria-hidden="true" />
              {label}
              <ArrowUpRight size={16} className="ml-auto text-text-muted" aria-hidden="true" />
            </a>
          );
        })}
      </div>
    </div>
  );
}
