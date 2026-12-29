import { getCookies } from 'better-auth/cookies';
import type { Auth } from '../auth';
import { ApiTokenAccessPolicyService, CredentialPolicyError } from '../services/api-token-access-policy.service';

/** Pinned Better Auth configuration, including custom names and both secure
 * deployment forms. No substring/hyphen guesses and no preference/MFA cookies.
 * session_data is included even while the current cookie cache is disabled. */
export function sessionAuthCookieNames(auth: Pick<Auth, 'options'>): readonly string[] {
  const options = auth.options ?? {};
  return Object.freeze([...new Set([false, true].flatMap(useSecureCookies => {
    const cookies = getCookies({ ...options, advanced: { ...options.advanced, useSecureCookies } });
    return [cookies.sessionToken.name, cookies.sessionData.name];
  }))]);
}

export function hasSessionAuthCookie(header: string | null, names: readonly string[]): boolean {
  if (!header) return false;
  return header.split(';').some(pair => {
    const name = pair.slice(0, pair.indexOf('=') < 0 ? pair.length : pair.indexOf('=')).trim();
    // Better Auth's cache reader accepts parseInt suffixes after base+'.'.
    // Treat every such suffix as credential presence, including malformed
    // chunks, rather than allowing an ambiguity to pick a different actor.
    return names.some(base => name === base || name.startsWith(base + '.'));
  });
}

/** Returns a transient raw value only to the resolver; never store this in
 * request context, errors or logs. Fetch Headers coalesces duplicate auth
 * fields with a comma; the exact grammar rejects those (even equal values). */
export function readApiTokenCredential(headers: Headers, names: readonly string[]): string | null {
  const kind = ApiTokenAccessPolicyService.selectCredential({
    authorization: headers.has('authorization'),
    session: hasSessionAuthCookie(headers.get('cookie'), names),
    agent: headers.has('x-agent-id') || headers.has('x-agent-secret'),
  });
  if (kind === 'session') return null;
  const value = headers.get('authorization')!;
  // Exact version, lengths and base64url alphabet. B/1 still checks canonical
  // unused bits and performs the fixed-size digest comparison on resolution.
  const match = /^Bearer (fst_pat_v1_[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43})$/i.exec(value);
  if (!match || !match[1].startsWith('fst_pat_v1_')) throw new CredentialPolicyError('INVALID_API_TOKEN');
  return match[1];
}
