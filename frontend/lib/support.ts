/** Where people reach Filestor support (also named in the subscriber
 *  agreement and the signup done step). */
export const SUPPORT_EMAIL = "support@filestor.com";

/** Opens a new email to support in the person's mail client
 *  (docs/design/account-menu-navigation.md). */
export function openSupportEmail(): void {
  window.location.href = `mailto:${SUPPORT_EMAIL}`;
}
