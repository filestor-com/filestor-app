import { authBaseUrl } from "../auth";

export function googleOAuthCallbackUrl(): string {
  return new URL("/api/auth/callback/google", authBaseUrl()).toString();
}
