import Link from "next/link";
import { MarketingPageHeading, MarketingPageShell } from "@/components/marketing-page-shell";

export const metadata = {
  title: "Company — Filestor",
};

export default function CompanyPage() {
  return (
    <MarketingPageShell activeHref="/company">
      <MarketingPageHeading title="Company" description="Filestor is built and operated by Mediumworx." />

      <section className="grid max-w-3xl gap-4 text-base leading-8 text-text-secondary">
        <p>
          We make tools for teams that want their files to feel like one place — wherever
          they actually live. Filestor is our take on a familiar explorer that spans local
          disks, customer-side agents, Cloudflare R2, and Amazon S3, without forcing anyone
          to learn a new mental model.
        </p>
        <p>
          We keep the product small on purpose: per-person pricing, sensible defaults, and the
          option to bring your own bandwidth via Cloudflare Tunnel when it matters. If
          you're evaluating Filestor for production, we'd rather hear from you than have
          you guess.
        </p>
      </section>

      <section className="max-w-3xl rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary p-6">
        <h2 className="text-base font-semibold text-text-primary">Mediumworx</h2>
        <p className="mt-2 text-sm text-text-secondary">
          Learn more about the company behind Filestor, our other products, and how to
          reach us.
        </p>
        <a
          href="https://www.mediumworx.com"
          target="_blank"
          rel="noreferrer"
          className="mt-4 inline-flex items-center justify-center rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover"
        >
          Visit mediumworx.com →
        </a>
      </section>

      <p className="text-xs text-text-muted">
        Looking for pricing instead? See the{" "}
        <Link href="/pricing" className="underline">pricing page</Link>.
      </p>
    </MarketingPageShell>
  );
}
