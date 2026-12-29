"use client";

import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useAuthHint } from "@/lib/auth-hint";
import { HOME_PATH } from "@/lib/landing";
import { MarketingPageShell } from "@/components/marketing-page-shell";
import { MarketingBoardPreview } from "@/components/marketing-board-preview";

export default function Home() {
  const session = useAppSession();
  const authHint = useAuthHint();
  // While the session fetch is in flight, fall back to the SSR cookie hint
  // so server + first client paint produce the same CTA label and target.
  // Same machinery as MarketingHeader — see lib/auth-hint.tsx.
  const signedIn = session.isPending ? authHint : Boolean(session.data?.user);

  // A signed-in visitor opens Home, the landing page after sign-in; the dev
  // bypass's CTA names Explorer and still opens it (docs/design/ui-refresh.md,
  // Appendix A, Landing).
  const primaryHref = !AUTH_ENABLED ? "/explorer" : signedIn ? HOME_PATH : "/signup";
  const primaryLabel = !AUTH_ENABLED
    ? "Open Dev Explorer"
    : signedIn
      ? "Open Filestor"
      : "Get Started";

  return (
    <MarketingPageShell>
      <header className="text-center">
        <h1 className="text-4xl max-[350px]:text-[2rem] leading-[1.08] font-title font-medium tracking-[-0.043em] text-balance sm:text-[clamp(2.5rem,5.5vw,3rem)] lg:text-[min(4.8vw,3.875rem)]">
          You and your AI agents.{" "}
          <span className="block text-accent lg:inline">One workspace.</span>
        </h1>
        <p className="mt-4 text-base leading-[1.45] font-medium tracking-tight text-balance text-text-secondary sm:text-lg lg:text-[min(1.75vw,1.375rem)]">
          Bring your notes, files, issues, and boards together in your own storage.{" "}
          <span className="block">Let AI agents file issues, create boards to track them, and submit fixes in linked pull requests.</span>
        </p>
        <a
          href={primaryHref}
          className="mt-6 inline-flex min-h-12 min-w-52 items-center justify-center rounded-lg bg-accent px-6 py-3 text-lg leading-7 font-semibold tracking-tight text-text-on-accent transition-colors hover:bg-accent-hover lg:min-w-60 lg:text-xl"
        >
          {primaryLabel}
        </a>
      </header>
      <MarketingBoardPreview />
    </MarketingPageShell>
  );
}
