import { docsNavigation } from "@/app/docs/_nav";
import { docsBreadcrumbs } from "@/app/docs/_nav-model";
import { GuideList, H2, InlineLink } from "./docs-components";

/** The overview is the first page in its group. List its siblings in sidebar order. */
export function GuideContents({ overview }: { overview: string }) {
  const group = docsBreadcrumbs(docsNavigation(), overview).at(-2);
  if (group?.children?.[0]?.path !== overview) throw new Error(`Unknown guide overview: ${overview}`);

  return (
    <section aria-labelledby="contents">
      <H2 id="contents">Contents</H2>
      <GuideList>
        {group.children.slice(1).map((page) => (
          <li key={page.id}>
            <InlineLink href={page.path!}>{page.label}</InlineLink> — {page.blurb}
          </li>
        ))}
      </GuideList>
    </section>
  );
}
