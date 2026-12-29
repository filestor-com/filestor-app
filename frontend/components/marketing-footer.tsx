import Link from "next/link";

const legalLinks = [
  { label: "Privacy Policy", href: "/privacy" },
  { label: "Terms of Use", href: "/terms" },
  { label: "Cookie Notice", href: "/cookies" },
  { label: "Subscriber Agreement", href: "/subscriber-agreement" },
  { label: "Consent Preferences", href: "/consent-preferences" },
];

const footerLink = "transition-colors hover:text-text-primary";

export function MarketingFooter() {
  return (
    <footer className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-border-subtle pt-6 text-xs text-text-muted">
      <div>Copyright © {new Date().getFullYear()} Mediumworx LLC. All rights reserved.</div>
      <nav aria-label="Legal" className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {legalLinks.map((link) => (
          <Link key={link.label} href={link.href} className={footerLink}>
            {link.label}
          </Link>
        ))}
      </nav>
    </footer>
  );
}
