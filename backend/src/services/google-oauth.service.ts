import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";

export type GoogleIdentity = {
  email: string;
  name: string | null;
  googleSub: string;
  image: string | null;
};

const googleJwks = createRemoteJWKSet(
  new URL("https://www.googleapis.com/oauth2/v3/certs"),
  { timeoutDuration: 5_000 },
);

type GoogleIdTokenVerifier = (
  idToken: string,
  audience: string,
) => Promise<JWTPayload>;

let injectedVerifier: GoogleIdTokenVerifier | null = null;

/** Test-only seam for route tests that mock Google's OAuth endpoints. */
export function __setGoogleIdTokenVerifierForTests(
  verifier: GoogleIdTokenVerifier | null,
): void {
  injectedVerifier = verifier;
}

/** Verify Google's signature and the security-critical registered claims.
 * `createRemoteJWKSet` caches Google's rotating public keys, avoiding the
 * production-only `tokeninfo` round trip Google documents as a debugging aid. */
export async function verifyGoogleIdToken(
  idToken: string,
  audience: string,
): Promise<JWTPayload> {
  if (injectedVerifier) return await injectedVerifier(idToken, audience);

  try {
    const { payload } = await jwtVerify(idToken, googleJwks, {
      audience,
      issuer: ["accounts.google.com", "https://accounts.google.com"],
    });
    return payload;
  } catch {
    // Keep JWT/JWKS parsing details out of the OAuth error redirect.
    throw new Error("Google identity verification failed");
  }
}

/** Exchange a Google authorization code and validate the returned identity.
 * Flow-specific state/cookie handling remains in the calling route. */
export async function exchangeGoogleAuthorizationCode(
  code: string,
  redirectUri: string,
  options: { expectedNonce?: string } = {},
): Promise<GoogleIdentity> {
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenRes.ok) throw new Error("Google token exchange failed");

  const tokenBody = await tokenRes.json() as { id_token?: string };
  if (!tokenBody.id_token) throw new Error("Google did not return an identity token");

  const clientId = process.env.GOOGLE_CLIENT_ID!;
  const info = await verifyGoogleIdToken(tokenBody.id_token, clientId);
  const audienceMatches = info.aud === clientId ||
    (Array.isArray(info.aud) && info.aud.includes(clientId));
  if (!audienceMatches || typeof info.sub !== "string" || typeof info.email !== "string") {
    throw new Error("Google identity did not match this app");
  }
  if (info.email_verified !== true) {
    throw new Error("Google email is not verified");
  }
  if (options.expectedNonce !== undefined && info.nonce !== options.expectedNonce) {
    throw new Error("Google identity token nonce mismatch");
  }

  return {
    email: info.email,
    name: typeof info.name === "string" ? info.name : null,
    googleSub: info.sub,
    image: typeof info.picture === "string" ? info.picture : null,
  };
}
