import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Code, Pre } from "@/app/docs/_components/docs-components";
import { NoEmailObfuscation } from "@/app/docs/api/_components/api-reference";

/** A heading's anchor: lowercase words joined by hyphens. */
export function headingId(text: string): string {
  return text.toLowerCase().replace(/[`'’]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function textOf(node: React.ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) return textOf((node as { props: { children?: React.ReactNode } }).props.children);
  return "";
}

const components: Components = {
  h1: ({ children }) => <h2 className="mt-12 scroll-mt-28 border-b border-border-subtle pb-3 text-2xl font-semibold tracking-tight text-text-primary">{children}</h2>,
  h2: ({ children }) => (
    <h2 id={headingId(textOf(children))} className="mt-12 scroll-mt-28 border-b border-border-subtle pb-3 text-2xl font-semibold tracking-tight text-text-primary">
      {children}
    </h2>
  ),
  h3: ({ children }) => <h3 id={headingId(textOf(children))} className="mt-8 scroll-mt-28 text-xl font-semibold text-text-primary">{children}</h3>,
  h4: ({ children }) => <h4 className="mt-6 text-base font-semibold text-text-primary">{children}</h4>,
  p: ({ children }) => <p className="mt-4 text-base leading-8 text-text-secondary">{children}</p>,
  a: ({ href = "", children }) =>
    href.startsWith("/") || href.startsWith("#")
      ? <Link href={href} className="font-medium text-accent underline underline-offset-2">{children}</Link>
      : <a href={href} className="font-medium text-accent underline underline-offset-2" target="_blank" rel="noreferrer">{children}</a>,
  strong: ({ children }) => <strong className="font-semibold text-text-primary">{children}</strong>,
  ul: ({ children }) => <ul className="mt-4 ml-6 list-disc space-y-2 text-base leading-7 text-text-secondary">{children}</ul>,
  ol: ({ children, start }) => <ol start={start} className="mt-4 ml-6 list-decimal space-y-2 text-base leading-7 text-text-secondary">{children}</ol>,
  li: ({ children }) => <li className="pl-1 [&>p:first-child]:mt-0">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-5 border-l-4 border-border pl-5">{children}</blockquote>,
  hr: () => <hr className="my-10 border-border-subtle" />,
  table: ({ children }) => (
    <div className="mt-5 overflow-x-auto rounded-xl border border-border-subtle">
      <table className="w-full border-collapse text-left text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => <th className="border-b border-border-subtle bg-bg-secondary px-4 py-3 font-semibold text-text-primary">{children}</th>,
  td: ({ children }) => <td className="border-b border-border-subtle px-4 py-3 align-top leading-6 text-text-secondary">{children}</td>,
  // A fenced block: the dark, copyable block; `@` is kept out of reach of a CDN's email obfuscation.
  pre: ({ children }) => <Pre><NoEmailObfuscation text={textOf(children).replace(/\n$/, "")} /></Pre>,
  code: ({ children }) => <Code>{children}</Code>,
};

export function CookbookMarkdown({ markdown }: { markdown: string }) {
  return <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{markdown}</ReactMarkdown>;
}
