"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  DARK_SCHEME_QUERY,
  THEME_CHOICES,
  THEME_STORAGE_KEY,
  normalizeThemeChoice,
  resolveTheme,
  type AppliedTheme,
  type ThemeChoice,
} from "@/lib/theme-resolution";

export { THEME_CHOICES as THEMES, type AppliedTheme, type ThemeChoice };

interface ThemeState {
  /** The user's choice; `system` until the stored choice has been read. */
  theme: ThemeChoice;
  /** The theme `<html>` shows: a forced page scheme, else the resolved choice. */
  appliedTheme: AppliedTheme;
  setTheme: (theme: ThemeChoice) => void;
  /** Force `<html>` to a scheme while a page needs it; `null` releases it. */
  forceTheme: (theme: AppliedTheme | null) => void;
}

const ThemeContext = createContext<ThemeState | null>(null);

function colorSchemeQuery(): MediaQueryList | null {
  try {
    return typeof window.matchMedia === "function" ? window.matchMedia(DARK_SCHEME_QUERY) : null;
  } catch {
    return null;
  }
}

function prefersDark(): boolean {
  return colorSchemeQuery()?.matches === true;
}

function readStoredTheme(): string | null {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY);
  } catch {
    return null; // blocked site data: fall back to `system`
  }
}

function writeStoredTheme(theme: ThemeChoice): void {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    /* blocked site data: the choice lasts for this page only */
  }
}

/** The one applied-theme setter. Writes `<html data-theme>` only when it
 *  differs, so a correct pre-paint value is never rewritten. */
export function applyTheme(theme: AppliedTheme): void {
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  // null until the stored choice is read on mount (server render has none).
  const [choice, setChoice] = useState<ThemeChoice | null>(null);
  const [systemDark, setSystemDark] = useState(false);
  const [forced, setForced] = useState<AppliedTheme | null>(null);

  useEffect(() => {
    setSystemDark(prefersDark());
    setChoice(normalizeThemeChoice(readStoredTheme()));
  }, []);

  // Follow the OS scheme only while `system` is selected.
  useEffect(() => {
    if (choice !== "system") return;
    const query = colorSchemeQuery();
    if (!query) return;
    setSystemDark(query.matches);
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [choice]);

  const resolved = choice === null ? null : resolveTheme(choice, systemDark);
  const applied = forced ?? resolved;

  useEffect(() => {
    if (applied !== null) applyTheme(applied);
  }, [applied]);

  const setTheme = useCallback((next: ThemeChoice) => {
    if (next === "system") setSystemDark(prefersDark());
    setChoice(next);
    writeStoredTheme(next);
  }, []);

  const value = useMemo<ThemeState>(
    () => ({
      theme: choice ?? "system",
      appliedTheme: applied ?? "light",
      setTheme,
      forceTheme: setForced,
    }),
    [choice, applied, setTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}

/** Hold `<html>` on `theme` while the calling component is mounted (a
 *  published page with a fixed scheme); `null` leaves the user's theme. */
export function useForcedTheme(theme: AppliedTheme | null): void {
  const { forceTheme } = useTheme();
  useEffect(() => {
    if (theme === null) return;
    forceTheme(theme);
    return () => forceTheme(null);
  }, [forceTheme, theme]);
}
