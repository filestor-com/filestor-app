/**
 * Home's path (docs/design/ui-refresh.md § 5.1), which is also the landing
 * page after sign-in (Appendix A, Landing): every post-sign-in fallback —
 * password, MFA, Google, the approval-return storage fallback, onboarding,
 * signup and invitation completion, and the dev auth bypass's redirects —
 * goes here unless an exactly validated approval `returnTo` takes
 * precedence. Pure, so server code, views and session helpers share one
 * value.
 */
export const HOME_PATH = "/home";
