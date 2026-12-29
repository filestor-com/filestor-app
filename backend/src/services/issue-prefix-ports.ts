/** Operations in the issue database catalog transaction, after live
 *  authorization. A refused claim leaves the caller's transaction usable. */
export interface IssuePrefixRepository {
  claim(organizationId: string, key: string, databaseId: string): Promise<boolean>;
  /** Only called at final catalog removal, never at archive or delete admission. */
  retire(organizationId: string, databaseId: string): Promise<boolean>;
}
