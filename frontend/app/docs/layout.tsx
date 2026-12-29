import { DocsNav } from "@/app/docs/_components/docs-nav";
import { docsNavigation } from "@/app/docs/_nav";
import { MarketingPageShell } from "@/components/marketing-page-shell";

/** Keep the sidebar mounted so the groups a reader opened stay open across docs pages. */
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return (
    <MarketingPageShell activeHref="/docs">
      <div className="grid w-full flex-1 grid-cols-1 content-start gap-10 lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:self-start lg:overflow-y-auto">
          <DocsNav tree={docsNavigation()} />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </MarketingPageShell>
  );
}
