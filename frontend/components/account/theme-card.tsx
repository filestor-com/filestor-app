"use client";

import { Palette } from "lucide-react";
import { THEMES, useTheme } from "@/lib/theme";
import { cx } from "@/components/ui/styles";

/**
 * Settings → Account's theme choice (docs/design/ui-refresh.md § 3.4, § 5.7):
 * the same four choices as the account menu's Theme submenu, as a radio
 * group. The choice applies at once and is remembered in this browser.
 */
export function ThemeCard() {
  const { theme, setTheme } = useTheme();
  return (
    <section
      aria-labelledby="account-theme-heading"
      className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]"
    >
      <div className="flex items-center gap-2 border-b border-border-subtle px-6 py-4">
        <Palette size={14} className="text-text-secondary" aria-hidden="true" />
        <h2 id="account-theme-heading" className="text-base font-semibold">Theme</h2>
      </div>
      <fieldset className="px-6 py-4">
        <legend className="sr-only">Theme</legend>
        <div className="flex flex-wrap gap-2">
          {THEMES.map((option) => (
            <label
              key={option.id}
              className={cx(
                "inline-flex cursor-pointer items-center gap-2 rounded-[var(--radius-button)] border px-3 py-1.5 text-control",
                "max-md:min-h-11",
                "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-solid has-[:focus-visible]:outline-accent",
                theme === option.id
                  ? "border-accent bg-accent-soft font-medium text-text-primary"
                  : "border-border-strong bg-bg-primary text-text-secondary hover:bg-bg-hover",
              )}
            >
              <input
                type="radio"
                name="account-theme"
                value={option.id}
                checked={theme === option.id}
                onChange={() => setTheme(option.id)}
                className="h-4 w-4 accent-accent focus-visible:outline-none"
              />
              {option.label}
            </label>
          ))}
        </div>
      </fieldset>
    </section>
  );
}
