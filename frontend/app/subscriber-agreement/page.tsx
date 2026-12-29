import { MONTHLY_RATE } from "@/lib/plan";
import { LegalPageShell, Section } from "@/components/legal-page-shell";

export const metadata = {
  title: "Subscriber Agreement — Filestor",
};

export default function SubscriberAgreementPage() {
  return (
    <LegalPageShell title="Subscriber Agreement" lastUpdated="December 28, 2026">
      <Section title="1. Overview">
        <p>
          This Subscriber Agreement (&ldquo;Agreement&rdquo;) is a binding contract between you
          (&ldquo;Subscriber&rdquo;) and Mediumworx LLC, doing business as Filestor
          (&ldquo;Provider&rdquo;), governing your subscription to and use of the Filestor
          platform. This Agreement supplements the Terms of Use and applies specifically to active
          plan subscriptions.
        </p>
      </Section>

      <Section title="2. Subscription Plans">
        <p>
          New Individual and Team subscriptions cost <strong>{MONTHLY_RATE}</strong>.
          Individual covers one person. Team billing counts the owner and each member from
          the time they join. Pending invitations are free. Existing subscriptions keep
          their previous pricing. Each subscription includes unlimited Cloudflare R2 / Amazon S3 / customer-side agent storage
          roots, group-based folder ACLs, full-text search across connected roots, and the
          bandwidth-saving direct-download handoffs (presigned URLs for object storage, Cloudflare
          Tunnel for agents).
        </p>
        <p>
          Your subscription is selected during onboarding and can be reviewed or changed from your
          Billing page.
        </p>
      </Section>

      <Section title="3. Service Level">
        <p>
          Filestor aims to maintain platform availability and the responsiveness of file
          operations. Scheduled maintenance windows will be communicated in advance when possible.
          Emergency maintenance may occur without prior notice to address security vulnerabilities
          or critical infrastructure issues.
        </p>
        <p>
          Availability of files served from your connected R2/S3 buckets depends on the storage
          provider you use. Availability of files served from your Filestor agent depends on the
          agent host&apos;s connectivity and the Cloudflare Tunnel configuration you maintain.
        </p>
      </Section>

      <Section title="4. Data Processing">
        <p>
          As a Subscriber, you direct Filestor to process your data — including listing files,
          reading content for preview and download, writing uploads, performing rename / move /
          copy / delete operations, and building search indexes. Filestor processes this data
          solely according to your instructions and configurations.
        </p>
        <p>
          Credentials you provide — R2/S3 access keys, agent enrollment tokens, Cloudflare Tunnel
          signing keys — are stored in our control-plane database (with agent enrollment secrets
          hashed). They are scoped to your organization and are not shared with other subscribers
          or accessible to Filestor staff except as required for platform maintenance with your
          consent.
        </p>
      </Section>

      <Section title="5. Subscriber Responsibilities">
        <p>
          You are responsible for: the accuracy of credentials provided to the platform (R2/S3
          keys, agent enrollment tokens, tunnel hostnames); the deployment and operation of any
          Filestor agents you install on your hosts, including the cloudflared configuration that
          fronts them; managing team member access, roles (viewer / editor / admin), groups, and
          ACL grants within your organization; the contents you upload and the files you make
          accessible through Filestor; maintaining adequate backups of your data independent of
          your storage providers; and complying with all applicable laws regarding the data you
          store and process.
        </p>
      </Section>

      <Section title="6. Intellectual Property">
        <p>
          Filestor owns all intellectual property rights in the platform, including the web app,
          APIs, the Filestor agent binary, the search-indexing pipeline, the Cloudflare Tunnel
          handoff, and documentation. Your subscription grants you a limited, non-exclusive,
          non-transferable right to use the platform during the subscription term.
        </p>
        <p>
          You retain all rights to your data, file contents, configurations, and access policies.
          Filestor claims no ownership over content you create or store through the Service.
        </p>
      </Section>

      <Section title="7. Cancellation">
        <p>
          You may cancel your subscription at any time from your Billing page. Upon cancellation,
          you retain access through the end of any prepaid period. After that, your account reverts
          to limited access and your control-plane data is retained for 30 days before deletion.
          Files in your connected R2/S3 buckets and on your agent hosts are not affected by
          cancellation.
        </p>
        <p>
          Filestor may terminate subscriptions for violations of the Terms of Use or this Agreement
          with written notice.
        </p>
      </Section>

      <Section title="8. Contact">
        <p>
          For questions about your subscription, contact us at{" "}
          <code className="rounded bg-bg-hover px-1 py-0.5 font-mono text-text-primary">support@filestor.com</code>.
        </p>
      </Section>
    </LegalPageShell>
  );
}
