"use client";

import Link from "next/link";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useAuthHint } from "@/lib/auth-hint";
import { AccountMenu } from "@/components/account-menu";
import { Brand } from "@/components/brand";
import { MarketingRepositories } from "@/components/marketing-repositories";
import { MarketingMobileMenu } from "@/components/marketing-mobile-menu";

const primaryNavLinks = [
  { label: "Pricing", href: "/pricing" },
  { label: "Docs", href: "/docs" },
  { label: "Company", href: "/company" },
];

const quietLink =
  "hidden rounded-md border border-border px-3 py-1.5 font-medium text-text-primary transition-colors hover:bg-bg-secondary sm:inline-flex";

/** The public site's sticky bar. Below 640 px the links move into the mobile
 *  menu and a signed-in visitor's account menu stays in the bar. */
export function MarketingHeader({ activeHref }: { activeHref?: string }) {
  const session = useAppSession();
  const authHint = useAuthHint();
  // While the session fetch is in flight, fall back to the server-rendered
  // cookie hint: SSR + first client paint both render the same chrome (so
  // no hydration mismatch, no layout jump). Once the fetch resolves, the
  // authoritative `session.data` takes over — a stale cookie (cookie set
  // but session invalid) becomes the only case that swaps from
  // AccountMenu to the signed-out controls.
  const signedIn = session.isPending ? authHint : Boolean(session.data?.user);

  return (
    <header className="sticky top-0 z-30 h-14 border-b border-border-subtle bg-bg-primary/85 backdrop-blur-md">
      <div className="mx-auto flex h-full max-w-7xl items-center justify-between gap-2 md:gap-6 px-4 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2 md:gap-6">
          <Link href="/" aria-label="Filestor home" className="transition-opacity hover:opacity-80">
            <Brand size="sm" />
          </Link>
          <nav className="hidden items-center gap-1 text-sm sm:flex">
            {primaryNavLinks.map((link) => (
              <Link
                key={link.label}
                href={link.href}
                aria-current={link.href === activeHref ? "page" : undefined}
                className={`rounded-md px-2 md:px-3 py-2 font-medium ${link.href === activeHref
                  ? "text-accent"
                  : "text-text-secondary transition-colors hover:text-text-primary"}`}
              >
                {link.label}
              </Link>
            ))}
          </nav>
        </div>
        <nav className="flex items-center gap-2 text-sm md:gap-3">
          <MarketingRepositories />
          {!AUTH_ENABLED ? (
            <Link href="/explorer" className={quietLink}>Explorer</Link>
          ) : signedIn ? (
            // The way back into the app is the account menu's Workspace
            // (docs/design/account-menu-navigation.md).
            <AccountMenu size={36} />
          ) : (
            <>
              <Link href="/login" className={quietLink}>Log In</Link>
              <Link
                href="/signup"
                className="hidden items-center justify-center rounded-md bg-accent px-3 py-1.5 font-medium text-text-on-accent transition-colors hover:bg-accent-hover sm:inline-flex"
              >
                Sign Up
              </Link>
            </>
          )}
          <MarketingMobileMenu
            links={primaryNavLinks}
            activeHref={activeHref}
            account={!AUTH_ENABLED ? "no-auth" : signedIn ? "signed-in" : "signed-out"}
          />
        </nav>
      </div>
    </header>
  );
}
