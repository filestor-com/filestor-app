import { LegalPageShell, Section } from "@/components/legal-page-shell";

export const metadata = {
  title: "Consent Preferences — Filestor",
};

export default function ConsentPreferencesPage() {
  return (
    <LegalPageShell title="Consent Preferences" lastUpdated="May 14, 2026">
      <Section title="1. Your Consent Choices">
        <p>
          Filestor respects your right to control how your data is collected and used. This page
          explains the categories of data processing you can opt into or out of.
        </p>
      </Section>

      <Section title="2. Essential Processing (Required)">
        <p>
          This cannot be disabled. Essential processing includes: authenticating your identity and
          maintaining your session; enforcing plan limits and entitlements; processing the file
          operations you initiate against your connected storage roots (R2, S3, agent); storing
          your organization membership, group memberships, and role / ACL assignments; issuing
          presigned URLs and Cloudflare Tunnel handoff URLs for direct downloads; and sending
          transactional emails (verification, password reset, invitations).
        </p>
      </Section>

      <Section title="3. Analytics (Optional)">
        <p>
          When enabled, we collect anonymized usage data to understand how the platform is used and
          where we can improve. This includes page views, feature usage frequency, and error rates.
          Analytics data is aggregated and cannot be traced back to individual users.
        </p>
        <p>
          You can opt out of analytics at any time. Opting out does not affect your access to any
          platform features.
        </p>
      </Section>

      <Section title="4. Product Communications (Optional)">
        <p>
          When enabled, we may send you emails about new features, platform updates, tips for using
          Filestor, and relevant product announcements. These are distinct from transactional
          emails (which are always sent for account security purposes).
        </p>
        <p>
          You can unsubscribe from product communications at any time using the link in any such
          email.
        </p>
      </Section>

      <Section title="5. Third-Party Data Sharing (Currently None)">
        <p>
          Filestor does not currently share your personal data with third parties for advertising
          or marketing purposes. Your file contents stay in the storage providers you connect
          (R2/S3) or on your agent hosts — they are not redistributed. If our data-sharing
          practices change in the future, we will update this page and request your explicit
          consent before any such sharing occurs.
        </p>
      </Section>

      <Section title="6. How to Update Your Preferences">
        <p>
          You can update your consent preferences at any time by visiting this page. Changes take
          effect immediately.
        </p>
        <p>
          For questions about consent or data processing, contact us at{" "}
          <code className="rounded bg-bg-hover px-1 py-0.5 font-mono text-text-primary">privacy@filestor.com</code>.
        </p>
      </Section>
    </LegalPageShell>
  );
}
