import type { ReactNode } from "react";
import { MarketingPageHeading, MarketingPageShell } from "@/components/marketing-page-shell";

export function LegalPageShell({
  title,
  lastUpdated,
  children,
}: {
  title: string;
  lastUpdated: string;
  children: ReactNode;
}) {
  return (
    <MarketingPageShell>
      <MarketingPageHeading title={title} description={`Last updated: ${lastUpdated}`} />
      <article className="grid max-w-3xl gap-8">{children}</article>
    </MarketingPageShell>
  );
}

export function Section({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="grid gap-3">
      <h2 id={id} className="scroll-mt-24 text-xl font-semibold tracking-tight text-text-primary">
        {title}
      </h2>
      <div className="grid gap-3 text-base leading-8 text-text-secondary">{children}</div>
    </section>
  );
}
