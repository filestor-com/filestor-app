import { LegalPageShell, Section } from "@/components/legal-page-shell";

export const metadata = {
  title: "Privacy Policy — Filestor",
};

export default function PrivacyPage() {
  return (
    <LegalPageShell title="Privacy Policy" lastUpdated="December 30, 2026">
      <Section title="1. Introduction">
        <p>
          Mediumworx LLC, doing business as Filestor (&ldquo;we&rdquo;, &ldquo;us&rdquo;, or &ldquo;our&rdquo;), operates the
          Filestor platform, which provides a multi-tenant file explorer that spans Cloudflare R2,
          Amazon S3, and customer-side agent storage. This Privacy Policy explains how we collect,
          use, disclose, and safeguard your information when you use our platform at filestor.com
          and associated services.
        </p>
        <p>
          By accessing or using Filestor, you agree to the terms of this Privacy Policy. If you do
          not agree, please discontinue use of the platform.
        </p>
      </Section>

      <Section title="2. Information We Collect">
        <p>
          <strong>Account Information:</strong> When you sign up, we collect your full name, email
          address, and password (hashed). If you sign in with Google, we receive your name, email,
          and Google account identifier. We do not store your Google password.
        </p>
        <p>
          <strong>Organization Data:</strong> We store organization names, membership records,
          role assignments (viewer / editor / admin), groups, and folder-level ACL grants that you
          create through the platform.
        </p>
        <p>
          <strong>Storage Root Metadata:</strong> We store metadata about the storage providers you
          connect, including bucket names, prefixes, region, and endpoint URLs for Cloudflare R2 and
          Amazon S3 roots, plus agent identifiers and configured root paths for customer-side
          agents. R2/S3 access keys are stored in our control-plane database to authenticate calls
          on your behalf; agent enrollment secrets are stored as SHA-256 hashes.
        </p>
        <p>
          <strong>Support requests</strong> include the name, email address, messages and
          attachments you submit to support. We store these with your ticket in our application
          database so we can respond and you can follow the conversation.
        </p>
        <p>
          <strong>Workspace files</strong> remain in your storage providers (R2/S3) or on your agent host.
          Bytes traverse our backend transiently for read/write operations, with bandwidth-optimized
          handoffs (presigned URLs for R2/S3; Cloudflare Tunnel for agents) that move data
          directly between your storage and your browser whenever possible.
        </p>
        <p>
          <strong>Search Index:</strong> When you trigger reindexing, we extract file names and the
          first 100&nbsp;KB of text-extension files into a per-organization SQLite full-text-search
          database on our server. This index is segregated by organization and is used only to
          power your in-app search.
        </p>
        <p>
          <strong>Usage Data:</strong> We collect information about how you interact with the
          platform, including pages visited, features used, API calls made, and file operation
          activity.
        </p>
        <p>
          <strong>Technical Data:</strong> We automatically collect IP addresses, browser type,
          operating system, device information, and referral URLs when you access the platform.
        </p>
      </Section>

      <Section title="3. How We Use Your Information">
        <p>
          We use collected information to: provide and maintain the Filestor platform; authenticate
          your identity and manage your sessions; process your file operations against the storage
          roots you have connected; send transactional emails (verification, password reset, invite
          notifications); enforce plan limits and entitlements; monitor platform health, security,
          and performance; and respond to support requests.
        </p>
        <p>We do not sell your personal information to third parties.</p>
      </Section>

      <Section title="4. Data Storage and Security">
        <p>
          Account data, organization records, ACL configurations, and storage-root metadata are
          stored in a Postgres database managed by our server infrastructure. Sessions are managed
          through Better Auth with HTTP-only secure cookies.
        </p>
        <p>
          Workspace file contents live in your connected storage — Cloudflare R2 / Amazon S3 buckets
          you control, or on agent hosts you operate. We do not maintain long-term copies of your
          workspace files outside of your storage providers. We store attachments you send to support with the ticket.
        </p>
        <p>
          We use HTTPS/TLS for all data in transit. Passwords are hashed before storage. Agent
          enrollment secrets are stored as SHA-256 hashes. Session tokens are scoped per user and
          expire after inactivity. Path-traversal protections gate every storage operation.
        </p>
      </Section>

      <Section title="5. Third-Party Services">
        <p>
          <strong>Google OAuth:</strong> If you choose to sign in with Google, your authentication
          is processed by Google. We receive only your name and email address.
        </p>
        <p>
          <strong>Cloudflare:</strong> We use Cloudflare for DNS, CDN, and the optional Cloudflare
          Tunnel handoff that routes agent downloads directly from your agent host to your browser.
          Cloudflare may process request metadata in accordance with their privacy policy.
        </p>
        <p>
          <strong>Cloudflare R2 / Amazon S3:</strong> When you connect a bucket root, your file
          contents reside in your own account at the storage provider. Filestor accesses these
          buckets only with the credentials you supply. We do not share your bucket contents with
          any other third party.
        </p>
      </Section>

      <Section title="6. Data Retention">
        <p>
          We retain your account data for as long as your account is active. Audit logs for file
          operations are retained for 90 days. Per-organization search indexes are kept until you
          delete the corresponding root or trigger a fresh reindex.
        </p>
        <p>
          When you delete your account, we remove your personal information from our active systems
          within 30 days. Some data may persist in encrypted backups for up to 90 additional days
          before being purged. Files in your connected R2/S3 buckets and on your agent hosts are
          your responsibility — we do not touch them on account deletion.
        </p>
      </Section>

      <Section title="7. Your Rights">
        <p>
          You may access and update your account information from your Account page. To request a
          copy of your personal data, or to delete your account, contact us at{" "}
          <code className="rounded bg-bg-hover px-1 py-0.5 font-mono text-text-primary">privacy@filestor.com</code>.
        </p>
        <p>
          If you are located in the European Economic Area, you have additional rights under GDPR
          including the right to data portability, the right to restrict processing, and the right
          to object to processing.
        </p>
      </Section>

      <Section title="8. Changes to This Policy">
        <p>
          We may update this Privacy Policy from time to time. We will notify you of material
          changes by posting the updated policy on this page and updating the &ldquo;Last
          updated&rdquo; date. Continued use of Filestor after changes constitutes acceptance of
          the updated policy.
        </p>
      </Section>

      <Section title="9. Contact">
        <p>
          For questions about this Privacy Policy, contact us at{" "}
          <code className="rounded bg-bg-hover px-1 py-0.5 font-mono text-text-primary">privacy@filestor.com</code>.
        </p>
      </Section>
    </LegalPageShell>
  );
}
