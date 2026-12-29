/** J/1 own-account metadata. Browser-safe DTOs only: no session/provider
 *  credentials, MFA material, ban details or administrative role fields. */
export interface AccountProfileResponse {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  username: string | null;
  displayUsername: string | null;
  /** Enrollment status only; never a secret, URI or backup code. */
  twoFactorEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One linked sign-in method. Provider access/refresh/ID tokens, their expiry
 *  and the credential password hash are never part of this contract. */
export interface LinkedAccountRead {
  id: string;
  providerId: string;
  /** Provider-side account identifier (the user ID for "credential"). */
  accountId: string;
  /** OAuth scopes recorded for the link; empty when none were stored. */
  scopes: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LinkedAccountListResponse {
  accounts: LinkedAccountRead[];
}
