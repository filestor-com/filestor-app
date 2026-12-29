import Link from "next/link";
import { MarketingPageHeading } from "@/components/marketing-page-shell";
import { CodeBlock } from "@/app/docs/_components/code-block";
import { DocsBreadcrumbs } from "@/app/docs/_components/docs-nav";
import { docsNavigation } from "@/app/docs/_nav";

/** A docs page: breadcrumbs, the page header and its content. The sidebar is in the docs layout. */
export function DocsArticle({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
}) {
  return (
    <article className="min-w-0 pb-12">
      <DocsBreadcrumbs tree={docsNavigation()} />
      <MarketingPageHeading title={title} description={description} />
      <div className="mt-2">{children}</div>
    </article>
  );
}

export function H2({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <h2 id={id} className="mt-12 scroll-mt-28 border-b border-border-subtle pb-3 text-2xl font-semibold tracking-tight text-text-primary">
      {children}
    </h2>
  );
}

export function H3({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-8 text-xl font-semibold text-text-primary">{children}</h3>;
}

export function P({ children }: { children: React.ReactNode }) {
  return <p className="mt-4 text-base leading-8 text-text-secondary">{children}</p>;
}

export function Code({ children }: { children: React.ReactNode }) {
  return (
    <code className="rounded bg-bg-hover px-1.5 py-0.5 font-mono text-[0.9em] text-text-primary">
      {children}
    </code>
  );
}

export function Pre({ children }: { children: React.ReactNode }) {
  return <CodeBlock>{children}</CodeBlock>;
}

export function Callout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mt-5 rounded-[var(--radius-panel)] border border-blue-200 bg-blue-50 px-4 py-3 text-base leading-7 text-blue-900">
      {children}
    </div>
  );
}

export function GuideList({ children }: { children: React.ReactNode }) {
  return <ul className="mt-4 ml-6 list-disc space-y-2 text-base leading-7 text-text-secondary">{children}</ul>;
}

/** A numbered list, for steps to follow in order. */
export function GuideSteps({ children }: { children: React.ReactNode }) {
  return <ol className="mt-4 ml-6 list-decimal space-y-2 text-base leading-7 text-text-secondary">{children}</ol>;
}

export function InlineLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="font-medium text-accent underline underline-offset-2">
      {children}
    </Link>
  );
}

export function UiPath({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded border border-border-subtle bg-bg-hover px-1.5 py-0.5 text-[0.9em] font-medium text-text-primary">
      {children}
    </span>
  );
}
