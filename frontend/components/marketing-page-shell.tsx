import type { ReactNode } from "react";
import { MarketingFooter } from "@/components/marketing-footer";
import { MarketingHeader } from "@/components/marketing-header";

/** The body doesn't scroll. Keep the sticky bar directly inside the public page's scroll container. */
export function MarketingPageShell({
  activeHref,
  children,
}: {
  activeHref?: string;
  children: ReactNode;
}) {
  return (
    <main className="h-screen overflow-y-auto [scrollbar-gutter:stable] bg-bg-primary text-text-primary">
      <MarketingHeader activeHref={activeHref} />
      <div className="mx-auto flex min-h-[calc(100vh-3.5rem)] max-w-7xl flex-col gap-12 px-4 pt-10 pb-8 sm:px-6 lg:px-8">
        {children}
        <MarketingFooter />
      </div>
    </main>
  );
}

export function MarketingPageHeading({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <header className="border-b border-border-subtle pb-8">
      <h1 className="text-4xl font-title font-medium tracking-tight text-text-primary">{title}</h1>
      <p className="mt-4 max-w-3xl text-base leading-8 text-text-secondary">{description}</p>
      {children}
    </header>
  );
}
