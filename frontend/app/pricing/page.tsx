import { MONTHLY_PRICE, SERVICE_CHARGE, TEAM_EXAMPLE } from "@/lib/plan";
import { filestorAppUrl } from "@/lib/marketing-repositories";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { MarketingPageHeading, MarketingPageShell } from "@/components/marketing-page-shell";

export const metadata = {
  title: "Pricing — Filestor",
};

type Plan = {
  tagline: string;
  features: string[];
  note?: string;
  cta: string;
  highlighted?: boolean;
} & (
  | { name: "Self-hosted" }
  | { name: "Individual" | "Team"; unit: string }
);

const PLANS: Plan[] = [
  {
    name: "Self-hosted",
    tagline: "Run Filestor from source on your own server.",
    features: [
      "No Filestor subscription or seat fees",
      "You manage updates and backups",
      "For personal, noncommercial, or internal business use under the Sustainable Use License",
      "Download the source from GitHub",
    ],
    cta: "View source code",
  },
  {
    name: "Individual",
    tagline: "For one person keeping personal files in order.",
    unit: "per month",
    features: [
      "Store and browse your files from anywhere",
      "Open Word, Excel, PowerPoint, PDF, photos, and videos right in the browser",
      "Search across every file you've added",
      "Connect your own cloud storage if you already have one",
    ],
    cta: "Start with Individual",
  },
  {
    name: "Team",
    tagline: "For families and small teams sharing files together.",
    unit: "per seat per month",
    features: [
      "Everything in Individual",
      "Pay for each member, including the owner",
      "Decide who can see and edit each folder",
      "Group people together to share access in one step",
    ],
    cta: "Start with Team",
    note: `${TEAM_EXAMPLE} Billing starts when a member joins. Pending invitations are free.`,
    highlighted: true,
  },
];

const actionClass =
  "mt-8 inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-5 py-2.5 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover";

export default function PricingPage() {
  return (
    <MarketingPageShell activeHref="/pricing">
      <MarketingPageHeading title="Pricing" description="Host Filestor yourself for free or choose a plan we host for you." />

      <section className="grid gap-6 lg:grid-cols-3">
        {PLANS.map((plan) => (
          <article
            key={plan.name}
            className={`flex flex-col rounded-[var(--radius-panel)] border bg-bg-secondary p-6 xl:p-8 ${
              plan.highlighted ? "border-accent" : "border-border-subtle"
            }`}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-primary">{plan.name}</h2>
              {plan.highlighted && (
                <span className="rounded-full bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-accent">
                  Most popular
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-text-secondary lg:min-h-10">{plan.tagline}</p>

            <div className="mt-6 lg:min-h-24">
              {plan.name === "Self-hosted" ? (
                <>
                  <p className="text-4xl font-semibold text-text-primary">Free</p>
                  <p className="mt-2 text-sm text-text-secondary">You cover hosting and storage costs.</p>
                </>
              ) : (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="text-4xl font-semibold text-text-primary">${MONTHLY_PRICE}</span>
                    <span className="text-sm text-text-secondary">{plan.unit}</span>
                  </div>
                  <div className="mt-2 flex items-baseline gap-2 text-text-secondary">
                    <span className="shrink-0 text-lg font-semibold">+ ${SERVICE_CHARGE}</span>
                    <span className="text-sm text-pretty">service charge per person, plus applicable tax</span>
                  </div>
                </>
              )}
            </div>

            <hr className="my-6 border-border-subtle" />

            <ul className="grid flex-1 content-start gap-3 text-sm text-text-secondary">
              {plan.features.map((feature) => (
                <li key={feature} className="flex items-start gap-2">
                  <span className="mt-1 inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-text-primary" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
            {plan.note && <p className="mt-4 text-sm text-text-secondary">{plan.note}</p>}

            {plan.name === "Self-hosted" ? (
              <a href={filestorAppUrl} target="_blank" rel="noopener noreferrer" className={actionClass}>
                {plan.cta} <ArrowUpRight size={16} aria-hidden="true" />
              </a>
            ) : (
              <Link href="/signup" className={actionClass}>{plan.cta}</Link>
            )}
          </article>
        ))}
      </section>

      <div className="rounded-[var(--radius-panel)] border border-emerald-500/30 bg-emerald-500/5 px-5 py-4">
        <p className="text-sm text-text-primary">
          <strong>30-day money-back guarantee for hosted plans.</strong>{" "}
          Cancel within 30 days for a full refund on subscription charges from your{" "}
          <Link href="/settings/billing" className="underline">Billing</Link> settings.
        </p>
        <p className="mt-1 text-xs text-text-muted">
          Service charge is non-refundable. Billed monthly.
        </p>
      </div>
    </MarketingPageShell>
  );
}
