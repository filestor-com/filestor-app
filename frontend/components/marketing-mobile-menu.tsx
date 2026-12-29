"use client";

import Link from "next/link";
import { useState } from "react";
import { Dialog } from "@/components/ui/dialog";

/** What the menu offers besides the page links: sign-in controls, Explorer (auth off), or nothing (the
 *  account menu stays in the header for a signed-in visitor). */
export type MobileMenuAccount = "signed-out" | "signed-in" | "no-auth";

const item = "block rounded-lg px-3 py-2.5 text-base font-medium transition-colors hover:bg-bg-hover";

/**
 * The marketing header's links below 640 px, where the inline links don't fit
 * (docs/design/fix-27-mobile-header-menu.md): a menu button that opens the
 * app's modal `Dialog` (focus trapped, Escape closes, focus returns to the button).
 */
export function MarketingMobileMenu({
  links,
  activeHref,
  account,
}: {
  links: readonly { label: string; href: string }[];
  activeHref?: string;
  account: MobileMenuAccount;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <>
      <button
        type="button"
        aria-label="Open menu"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-bg-secondary hover:text-text-primary sm:hidden"
      >
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
      </button>
      <Dialog open={open} onClose={close} title="Menu" restoreFocus>
        <nav aria-label="Site" className="flex flex-col gap-1">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onClick={close}
              aria-current={link.href === activeHref ? "page" : undefined}
              className={`${item} ${link.href === activeHref ? "text-accent" : "text-text-primary"}`}
            >
              {link.label}
            </Link>
          ))}
        </nav>
        {account !== "signed-in" && (
          <div className="mt-4 flex flex-col gap-2 border-t border-border-subtle pt-4">
            {account === "no-auth" ? (
              <Link href="/explorer" onClick={close} className={`${item} text-text-primary`}>
                Explorer
              </Link>
            ) : (
              <>
                <Link
                  href="/login"
                  onClick={close}
                  className="rounded-lg border border-border px-3 py-2.5 text-center text-base font-medium text-text-primary transition-colors hover:bg-bg-hover"
                >
                  Log In
                </Link>
                <Link
                  href="/signup"
                  onClick={close}
                  className="rounded-lg bg-accent px-3 py-2.5 text-center text-base font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
                >
                  Sign Up
                </Link>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          onClick={close}
          className="mt-4 w-full rounded-lg px-3 py-2 text-sm font-medium text-text-secondary transition-colors hover:bg-bg-hover hover:text-text-primary"
        >
          Close
        </button>
      </Dialog>
    </>
  );
}
