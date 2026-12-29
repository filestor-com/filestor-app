import { validateSignupToken } from "./signup-token-gate";
import type { SignupVerificationDeps } from "../services/signup-verification.service";

export type AuthRequestHandler = (request: Request) => Promise<Response>;

/** Canonical email-signup gate used by production and integration harnesses. */
export async function handleTokenGatedEmailSignup(
  deps: SignupVerificationDeps,
  request: Request,
  set: { status?: number | string },
  handleAuth: AuthRequestHandler,
) {
  const result = await validateSignupToken(deps, request);
  if (result.deny) {
    set.status = result.deny.status;
    return result.deny.body;
  }
  const response = await handleAuth(request);
  if (response.ok) {
    await result.commit().catch((error) => {
      console.error("signup-token commit failed after successful sign-up", { error });
    });
  }
  return response;
}
