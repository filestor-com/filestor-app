import Link from "next/link";
import { LegalPageShell, Section } from "@/components/legal-page-shell";

export const metadata = {
  title: "Cookie Notice — Filestor",
};

export default function CookiesPage() {
  return (
    <LegalPageShell title="Cookie Notice" lastUpdated="May 14, 2026">
      <Section title="1. What Are Cookies">
        <p>
          Cookies are small text files placed on your device when you visit a website. They help
          the site recognize your device and store information about your preferences or past
          actions.
        </p>
      </Section>

      <Section title="2. How Filestor Uses Cookies">
        <p>Filestor uses cookies and similar technologies for the following purposes:</p>
        <p>
          <strong>Essential Cookies:</strong> These are required for the platform to function. They
          include session cookies that maintain your authentication state, the active-organization
          selection, and CSRF protection tokens. These cookies cannot be disabled without breaking
          core functionality.
        </p>
        <p>
          <strong>Preference Cookies:</strong> These store your UI preferences such as theme
          (light / dark / Win11 variants) and explorer sidebar state. They improve your experience
          but are not strictly necessary.
        </p>
        <p>
          <strong>Analytics Cookies:</strong> We may use analytics cookies to understand how users
          interact with the platform — which pages are visited, which features are used, and where
          users encounter errors. This data is aggregated and anonymized.
        </p>
      </Section>

      <Section title="3. Cookies We Set">
        <p>
          <strong>Session Cookie (Better Auth):</strong> Identifies your authenticated session.
          Expires when you log out or after the session timeout period. This cookie is HTTP-only
          and Secure.
        </p>
        <p>
          <strong>Active Organization Cookie:</strong> Tracks the organization you&apos;re working
          in so you don&apos;t need to re-select it on each visit.
        </p>
        <p>
          <strong>Theme Preference:</strong> A local-only cookie or localStorage entry that
          remembers your selected theme across visits.
        </p>
      </Section>

      <Section title="4. Third-Party Cookies">
        <p>
          <strong>Google OAuth:</strong> If you sign in with Google, Google may set cookies during
          the authentication flow. These are governed by Google&apos;s privacy policy.
        </p>
        <p>
          <strong>Cloudflare:</strong> Our CDN, DNS, and tunnel provider may set cookies for
          security and performance purposes, including bot detection and edge routing. The
          Cloudflare Tunnel handoff used for direct agent downloads passes through Cloudflare&apos;s
          edge but does not introduce additional Filestor-set cookies on the customer&apos;s
          tunnel hostname.
        </p>
      </Section>

      <Section title="5. Managing Cookies">
        <p>
          You can control cookies through your browser settings. Most browsers allow you to block
          or delete cookies. However, blocking essential cookies will prevent you from using
          Filestor.
        </p>
        <p>
          To manage your cookie preferences for Filestor specifically, visit the{" "}
          <Link href="/consent-preferences" className="underline">Consent Preferences</Link> page.
        </p>
      </Section>

      <Section title="6. Contact">
        <p>
          For questions about our use of cookies, contact us at{" "}
          <code className="rounded bg-bg-hover px-1 py-0.5 font-mono text-text-primary">privacy@filestor.com</code>.
        </p>
      </Section>
    </LegalPageShell>
  );
}
