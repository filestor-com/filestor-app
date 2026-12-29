import { notFound } from "next/navigation";
import { DocsArticle } from "@/app/docs/_components/docs-components";
import { CookbookMarkdown } from "@/app/docs/cookbook/_components/cookbook-markdown";
import { cookbook, findCookbookPage } from "@/app/docs/cookbook/_cookbook";

export const dynamicParams = false;

export function generateStaticParams() {
  return cookbook().flatMap(({ series, pages }) =>
    pages.filter((page) => page.slug !== "index").map((page) => ({ series: series.slug, slug: page.slug })));
}

export async function generateMetadata({ params }: { params: Promise<{ series: string; slug: string }> }) {
  const { series, slug } = await params;
  return { title: `${findCookbookPage(series, slug)?.title ?? "Cookbook"} - Filestor Docs` };
}

export default async function CookbookRecipePage({ params }: { params: Promise<{ series: string; slug: string }> }) {
  const { series, slug } = await params;
  const page = slug === "index" ? undefined : findCookbookPage(series, slug);
  if (!page) notFound();
  return (
    <DocsArticle title={page.title} description={page.description}>
      <CookbookMarkdown markdown={page.markdown} />
    </DocsArticle>
  );
}
