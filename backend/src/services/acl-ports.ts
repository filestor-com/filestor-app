// Port owned by the ACL slice. AclService depends on this interface;
// the Drizzle implementation lives in db/repositories/ and imports it
// via `import type` (the only service→repository edge the layer rules
// allow, and it points the other way).

export interface AclRepository {
  /** Every (path, permission) ACL row granted to `userId`'s groups on
   *  `rootId` — the group_acl ⋈ group_member join behind canReadPath.
   *  `permission` is always "viewer" (grants are read-scope only). */
  listGrantsForUserOnRoot(
    userId: string,
    rootId: string,
  ): Promise<Array<{ path: string; permission: string }>>;

  /** Every ACL path granted to `userId`'s groups across ALL roots —
   *  the one-query read behind getReadableScopes. Root scoping is the
   *  caller's job (it filters against the org's restricted roots). */
  listGrantPathsForUser(userId: string): Promise<Array<{ rootId: string; path: string }>>;
  /** Every group grant on a root, for showing which groups can read a path. */
  listGroupGrantsOnRoot(rootId: string): Promise<Array<{ groupId: string; path: string }>>;
}
