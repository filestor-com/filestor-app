import { notFound } from "next/navigation";
import { DocsArticle } from "@/app/docs/_components/docs-components";
import { CookbookMarkdown } from "@/app/docs/cookbook/_components/cookbook-markdown";
import { cookbook, findCookbookPage } from "@/app/docs/cookbook/_cookbook";

export const dynamicParams = false;

export function generateStaticParams() {
  return cookbook().map(({ series }) => ({ series: series.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ series: string }> }) {
  const { series } = await params;
  return { title: `${findCookbookPage(series, "index")?.title ?? "Cookbook"} - Filestor Docs` };
}

/** A series' landing page: its `index.md`. */
export default async function CookbookSeriesPage({ params }: { params: Promise<{ series: string }> }) {
  const { series } = await params;
  const page = findCookbookPage(series, "index");
  if (!page) notFound();
  return (
    <DocsArticle title={page.title} description={page.description}>
      <CookbookMarkdown markdown={page.markdown} />
    </DocsArticle>
  );
}
