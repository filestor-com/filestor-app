"use client";

import { HomePage } from "@/components/home/home-page";

/** Home. The workspace shell around it resolves the session first and
 *  supplies the sidebar, the search palette and the page's `<main>`
 *  (docs/design/ui-refresh.md § 4.1, § 5.1). */
export default function HomeRoutePage() {
  return <HomePage />;
}
