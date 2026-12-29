const SIGNUP_INTENT_STORAGE_KEY = "filestor.signup.intentToken";

export function rememberSignupIntentToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(SIGNUP_INTENT_STORAGE_KEY, token);
    else sessionStorage.removeItem(SIGNUP_INTENT_STORAGE_KEY);
  } catch {
    // Private browsing and storage policies can disable sessionStorage.
  }
}

export function readSignupIntentToken(): string | null {
  try {
    return sessionStorage.getItem(SIGNUP_INTENT_STORAGE_KEY);
  } catch {
    return null;
  }
}
