"use client";

import type { ReactNode } from "react";

type BrandSize = "md" | "sm";

type BrandProps = {
  href?: string;
  className?: string;
  section?: string;
  /** `sm` is the compact mark for slim header bars (the docs bar). */
  size?: BrandSize;
};

function BrandInner({ section, size = "md" }: { section?: string; size?: BrandSize }) {
  const small = size === "sm";
  return (
    <div className={`flex items-center ${small ? "gap-2" : "gap-3"}`}>
      <div
        className={`flex items-center justify-center bg-accent text-text-on-accent shadow-[0_8px_24px_-12px_var(--color-shadow)] ring-1 ring-white/10 ${
          small ? "h-7 w-7 rounded-lg" : "h-9 w-9 rounded-xl"
        }`}
      >
        <svg
          width={small ? 15 : 18}
          height={small ? 15 : 18}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M4 7.5h16" />
          <path d="M4 12h16" />
          <path d="M4 16.5h10" />
          <path d="M18 16.5h2" />
          <path d="M18 7.5v9" />
        </svg>
      </div>
      <div className={`${small ? "text-base" : "text-xl"} font-semibold leading-none tracking-tight text-text-primary`}>
        Filestor
        {section && <span className="font-normal text-text-muted"> | {section}</span>}
      </div>
    </div>
  );
}

export function Brand({ href, className = "", section, size }: BrandProps) {
  const inner: ReactNode = <BrandInner section={section} size={size} />;
  if (href) {
    return (
      <a href={href} className={`transition-opacity hover:opacity-80 ${className}`} aria-label="Filestor home">
        {inner}
      </a>
    );
  }
  return <div className={className}>{inner}</div>;
}
