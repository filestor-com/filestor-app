import { cx, focusRing } from "@/components/ui/styles";

/** A link to GitHub: a new tab, no opener, no referrer. */
export function GitHubLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cx("text-accent underline-offset-2 hover:underline", focusRing, className)}>
      {children}
    </a>
  );
}
