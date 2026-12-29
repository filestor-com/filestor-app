import { notFound } from "next/navigation";
import { DocsArticle } from "@/app/docs/_components/docs-components";
import { ApiAreaReference } from "@/app/docs/api/_components/api-area-reference";
import { apiAreas } from "@/app/docs/api/_reference";

export const dynamicParams = false;

export function generateStaticParams() {
  return apiAreas.map((area) => ({ area: area.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ area: string }> }) {
  const { area: slug } = await params;
  const area = apiAreas.find((candidate) => candidate.slug === slug);
  return { title: `${area ? `${area.title} API` : "API"} - Filestor Docs` };
}

export default async function ApiAreaPage({ params }: { params: Promise<{ area: string }> }) {
  const { area: slug } = await params;
  const area = apiAreas.find((candidate) => candidate.slug === slug);
  if (!area) notFound();
  return (
    <DocsArticle title={`${area.title} API`} description={area.blurb}>
      <ApiAreaReference area={area} />
    </DocsArticle>
  );
}
