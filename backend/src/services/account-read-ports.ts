import type { PrincipalReadRepositoryPort } from "./principal-read-ports";

/** Own-profile facts. `banned`/`banExpires` are internal live-identity facts
 *  for the service decision; presenters never emit them. Administrative role,
 *  appRole, ban reason and every credential column are never read. */
export interface AccountProfileRecord {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  username: string | null;
  displayUsername: string | null;
  twoFactorEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
  banned: boolean | null;
  banExpires: Date | null;
}

/** Linked sign-in method metadata. The repository never selects provider
 *  access/refresh/ID tokens, their expiry timestamps or the password hash. */
export interface LinkedAccountRecord {
  id: string;
  /** Owner binding for the service's recheck; not part of the wire DTO. */
  userId: string;
  providerId: string;
  accountId: string;
  /** Stored comma-joined OAuth scope text, unchanged. */
  scope: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AccountReadRepositoryPort {
  readAccountProfile(userId: string): Promise<AccountProfileRecord | null>;
  /** Only rows owned by `userId`, in stable createdAt/id order. */
  listLinkedAccounts(userId: string): Promise<LinkedAccountRecord[]>;
}

/** Live identity and exact issuing-membership revalidation reuse F/1's
 *  narrow principal reads instead of a second membership query. */
export type AccountActorPort = Pick<PrincipalReadRepositoryPort, "readPrincipalUser" | "readActorMembership">;
