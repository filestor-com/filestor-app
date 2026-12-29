/**
 * SEC-02: the invitation acceptance secret.
 *
 * The emailed accept link is `/accept-invitation/<id>#token=<secret>`. The
 * secret rides in the URL fragment, which the browser never sends to a
 * server or in a Referer header. The accept page captures it once, keeps it
 * in this tab's sessionStorage (so it survives a Google sign-in round trip or
 * a "Log in" detour in the same tab), and strips it from the address bar.
 * The backend requires it to create a new account from the invitation; the
 * invitation ID alone, which workspace managers can read, is not enough.
 */
import { INVITATION_ACCEPTANCE_TOKEN_PATTERN as TOKEN_PATTERN } from "@filestor/shared/invitation-acceptance";

const STORAGE_PREFIX = "filestor.invitationToken.";

function storageKey(invitationId: string): string {
  return `${STORAGE_PREFIX}${invitationId}`;
}

function readStored(invitationId: string): string | null {
  try {
    const value = window.sessionStorage.getItem(storageKey(invitationId));
    return value && TOKEN_PATTERN.test(value) ? value : null;
  } catch {
    return null;
  }
}

/** Capture the secret from `#token=` (then remove the fragment from the
 *  address bar), falling back to one captured earlier in this tab. */
export function captureInvitationToken(invitationId: string): string | null {
  if (typeof window === "undefined") return null;
  const fragment = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const fromLink = fragment.get("token");
  if (fragment.has("token")) {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
  }
  if (fromLink && TOKEN_PATTERN.test(fromLink)) {
    try {
      window.sessionStorage.setItem(storageKey(invitationId), fromLink);
    } catch {
      // Storage unavailable (private mode quotas): the in-memory value still
      // serves this page view.
    }
    return fromLink;
  }
  return readStored(invitationId);
}

/** Forget the secret once the invitation is accepted. */
export function clearInvitationToken(invitationId: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(storageKey(invitationId));
  } catch {
    // Nothing to clear.
  }
}
