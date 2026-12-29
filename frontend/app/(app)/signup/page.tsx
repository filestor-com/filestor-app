"use client";

import { Suspense } from "react";
import { SignupWizard } from "@/components/signup/signup-wizard";

/** Outer wrapper exists to satisfy Next 15's prerender constraint:
 *  `useSearchParams()` (inside the wizard's ViewModel) triggers
 *  client-side bailout, which `next build` refuses to generate without an
 *  explicit Suspense boundary somewhere ABOVE the hook call. Splitting
 *  the inner content into its own component is the documented pattern.
 *  The fallback is null — the signup wizard's own loading state takes
 *  over once the inner component mounts. */
export default function SignupPage() {
  return (
    <Suspense fallback={null}>
      <SignupWizard />
    </Suspense>
  );
}
