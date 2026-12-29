import { cookies, headers } from "next/headers";
import { AuthHintProvider } from "@/lib/auth-hint";

export const dynamic = "force-dynamic";

/** Request-bound shell for authenticated and nonce-protected routes. Public
 * marketing/docs/legal routes remain under the static root layout. */
export default async function ApplicationLayout({ children }: { children: React.ReactNode }) {
  await headers();
  const cookieStore = await cookies();
  const sessionHint =
    cookieStore.has("better-auth.session_token") ||
    cookieStore.has("__Host-better-auth.session_token");
  return <AuthHintProvider value={sessionHint}>{children}</AuthHintProvider>;
}
