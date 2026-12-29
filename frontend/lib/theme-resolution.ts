/**
 * Theme resolution: the one place that turns a stored theme choice (legacy
 * names included) into the theme applied to `<html data-theme>`. Pure — no
 * React, no DOM — so the root layout's pre-paint script, `ThemeProvider` and
 * the middleware CSP all share it (docs/design/ui-refresh.md § 3.4).
 */

/** The `localStorage` key holding the user's theme choice. */
export const THEME_STORAGE_KEY = "filestor-theme";

/** What the user picks. `system` follows `prefers-color-scheme`. */
export type ThemeChoice = "light" | "dark" | "high-contrast" | "system";

/** What `<html data-theme>` shows; the theme CSS is scoped by these values. */
export type AppliedTheme = "light" | "dark" | "high-contrast";

export const THEME_CHOICES: ReadonlyArray<{ id: ThemeChoice; label: string }> = [
  { id: "light", label: "Light" },
  { id: "dark", label: "Dark" },
  { id: "high-contrast", label: "High contrast" },
  { id: "system", label: "System" },
];

/** Every value the store may hold, current and legacy, mapped to its choice.
 *  Anything else (missing, cleared, unknown) is `system`, the default. */
const STORED_THEME_CHOICES: Readonly<Record<string, ThemeChoice>> = {
  light: "light",
  dark: "dark",
  "high-contrast": "high-contrast",
  system: "system",
  "win11-light": "light",
  macos: "light",
  "win11-dark": "dark",
};

/** Normalize a stored value (legacy names included) to the user's choice. */
export function normalizeThemeChoice(stored: string | null | undefined): ThemeChoice {
  return typeof stored === "string" && Object.prototype.hasOwnProperty.call(STORED_THEME_CHOICES, stored)
    ? STORED_THEME_CHOICES[stored]
    : "system";
}

/**
 * The resolver as data: each stored value maps to the theme applied under a
 * light and under a dark OS scheme (`[light, dark]`). The pre-paint script
 * inlines this table verbatim, so it resolves exactly as `resolveTheme` does.
 */
export const THEME_RESOLUTION: Readonly<Record<string, readonly [AppliedTheme, AppliedTheme]>> = Object.fromEntries(
  Object.entries(STORED_THEME_CHOICES).map(([stored, choice]) => [
    stored,
    choice === "system" ? (["light", "dark"] as const) : ([choice, choice] as const),
  ]),
);

/** Resolve a stored value or choice to the theme `<html>` should show. The
 *  same lookup the pre-paint script performs on the same table. */
export function resolveTheme(stored: string | null | undefined, prefersDark: boolean): AppliedTheme {
  const row =
    typeof stored === "string" && Object.prototype.hasOwnProperty.call(THEME_RESOLUTION, stored)
      ? THEME_RESOLUTION[stored]
      : THEME_RESOLUTION.system;
  return row[prefersDark ? 1 : 0];
}

export const DARK_SCHEME_QUERY = "(prefers-color-scheme: dark)";

/**
 * The root layout's pre-paint script. Its body is a constant (built once from
 * the table above), so the app CSP can allow it by hash. Storage or
 * `matchMedia` that throws (blocked site data, old browsers) falls back to
 * `system` / a light scheme instead of aborting.
 */
export const PRE_PAINT_THEME_SCRIPT =
  "(function(){" +
  `var t=${JSON.stringify(THEME_RESOLUTION)},s=null,d=false;` +
  `try{s=window.localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)})}catch(e){}` +
  `try{d=window.matchMedia(${JSON.stringify(DARK_SCHEME_QUERY)}).matches===true}catch(e){}` +
  "var r=typeof s===\"string\"&&Object.prototype.hasOwnProperty.call(t,s)?t[s]:t.system;" +
  "document.documentElement.setAttribute(\"data-theme\",r[d?1:0])" +
  "})()";

/**
 * CSP source for `PRE_PAINT_THEME_SCRIPT`: `'sha256-<base64>'` of its exact
 * text. Pinned here so the Edge middleware needs no hashing at request time;
 * `tests/lib/theme-resolution.test.ts` recomputes it from the script and
 * `scripts/check-csp-nonce.mjs` checks it against the built page.
 */
export const PRE_PAINT_THEME_SCRIPT_CSP_HASH = "'sha256-QGTw54UmeAyUbc5SX2+j1ake1NccZgpT/Cn8nTi6qFI='";
