import Link from "next/link";
import { DocsArticle, H2, H3, P } from "@/app/docs/_components/docs-components";
import { docsNavigation } from "@/app/docs/_nav";
import { docsNavLabel, docsPages, type DocsNavNode } from "@/app/docs/_nav-model";

export const metadata = {
  title: "Docs - Filestor",
};

export default function DocsIndexPage() {
  const [root, ...sections] = docsNavigation();
  return (
    <DocsArticle
      title={root.label}
      description="Guides for setting up Filestor, running a workspace, managing notes and files, and tracking work in Issues and Boards, plus the API for automating it all."
    >
      {sections.map((section) => (
        <section key={section.id} aria-labelledby={`${section.id.replaceAll("/", "-")}-docs`}>
          <H2 id={`${section.id.replaceAll("/", "-")}-docs`}>{docsNavLabel(section)}</H2>
          {section.children && section.blurb && <P>{section.blurb}</P>}
          {section.id === "user-guide" ? section.children?.map((group) => (
            <div key={group.id}>
              <H3>{docsNavLabel(group)}</H3>
              <PageCards node={group} />
            </div>
          )) : <PageCards node={section} />}
        </section>
      ))}
    </DocsArticle>
  );
}

function PageCards({ node }: { node: DocsNavNode }) {
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2">
      {docsPages([node]).map((page) => (
        <li key={page.id}>
          <Link
            href={page.path!}
            className="block h-full rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary px-4 py-3 transition-colors hover:border-border hover:bg-bg-hover"
          >
            <div className="text-base font-medium text-text-primary">{page.label}</div>
            {page.blurb && <div className="mt-0.5 text-sm leading-6 text-text-secondary">{page.blurb}</div>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
