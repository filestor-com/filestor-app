/**
 * Branded HTML + text email templates. Shared between Better Auth's auth
 * emails (password reset, email verification) and our own flows (signup
 * verification codes). Keeps the brand bar, wordmark, footer, and
 * do-not-reply notice in a single place so all transactional email looks
 * and feels consistent.
 *
 * Pure tables for max email-client compatibility (Gmail/Outlook/Apple Mail).
 */

type RenderedEmail = { html: string; text: string };

const BRAND = "Filestor";

/** Minimal HTML escape — sanitizes interpolated values against accidental
 *  injection in case future templates take user-supplied content. */
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatAmount(amount: number, currency: string): string {
  const zeroDecimal = new Set(["jpy", "krw", "vnd", "huf", "isk", "twd"]);
  const divisor = zeroDecimal.has(currency.toLowerCase()) ? 1 : 100;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  }).format(amount / divisor);
}

function ctaButtonHtml(url: string, label: string): string {
  return `<a href="${escapeHtml(url)}" style="display:inline-block;padding:14px 28px;background:#2563eb;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">${escapeHtml(label)}</a>`;
}

function invoiceLinkHtml(url: string, buttonLabel = "View invoice on Stripe"): string {
  const safeUrl = escapeHtml(url);
  return `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:2px 0 20px;">
              ${ctaButtonHtml(url, buttonLabel)}
            </td></tr>
          </table>
          <p style="margin:8px 0 22px;font-size:13px;line-height:1.5;color:#64748b;">
            Or copy and paste this link into your browser:<br>
            <a href="${safeUrl}" style="color:#2563eb;text-decoration:none;word-break:break-all;">${safeUrl}</a>
          </p>`;
}

/** Wraps a body block in the branded chrome (header, wordmark, footer,
 *  do-not-reply notice). The body is inserted as raw HTML — callers MUST
 *  sanitize/escape user content before passing it in. */
function wrapHtml(bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Filestor</title>
</head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172a;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f8fafc;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">

        <!-- Brand bar -->
        <tr><td style="padding:24px 32px;background:#0f172a;color:#ffffff;" align="center">
          <table role="presentation" cellspacing="0" cellpadding="0" border="0">
            <tr>
              <td style="vertical-align:middle;width:44px;">
                <!-- Stacked-bars logo mark on the blue brand square. -->
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="background:#2563eb;border-radius:10px;">
                  <tr><td align="center" valign="middle" style="width:36px;height:36px;padding:0;">
                    <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="width:14px;">
                      <tr><td style="height:2px;background:#ffffff;border-radius:1px;font-size:0;line-height:0;">&nbsp;</td></tr>
                      <tr><td style="height:3px;font-size:0;line-height:0;">&nbsp;</td></tr>
                      <tr><td style="height:2px;background:#ffffff;border-radius:1px;font-size:0;line-height:0;">&nbsp;</td></tr>
                      <tr><td style="height:3px;font-size:0;line-height:0;">&nbsp;</td></tr>
                      <tr><td style="height:2px;background:#ffffff;border-radius:1px;font-size:0;line-height:0;">&nbsp;</td></tr>
                    </table>
                  </td></tr>
                </table>
              </td>
              <td style="vertical-align:middle;padding-left:12px;font-size:18px;font-weight:600;letter-spacing:-0.01em;">
                Filestor
              </td>
            </tr>
          </table>
        </td></tr>

        <!-- Body (caller-supplied) -->
        <tr><td style="padding:36px 32px 8px;">
          ${bodyHtml}
        </td></tr>

        <!-- Wordmark + tagline -->
        <tr><td style="padding:24px 32px;text-align:center;border-top:1px solid #e2e8f0;">
          <p style="margin:0;font-size:20px;font-weight:700;letter-spacing:-0.01em;color:#0f172a;">Filestor</p>
          <p style="margin:4px 0 0;font-size:13px;line-height:1.4;color:#64748b;">Files, simply yours.</p>
        </td></tr>

        <!-- Footer links -->
        <tr><td style="padding:18px 32px;background:#f8fafc;text-align:center;font-size:12px;line-height:1.6;color:#94a3b8;">
          <a href="mailto:support@filestor.com" style="color:#475569;text-decoration:none;">Contact us</a>
          <span style="color:#cbd5e1;"> | </span>
          <a href="https://filestor.com/terms" style="color:#475569;text-decoration:none;">Terms and conditions</a>
          <span style="color:#cbd5e1;"> | </span>
          <a href="https://filestor.com/privacy" style="color:#475569;text-decoration:none;">Privacy policy</a>
        </td></tr>

        <!-- Do-not-reply notice -->
        <tr><td style="padding:14px 32px 4px;background:#f8fafc;text-align:center;font-size:11px;line-height:1.6;color:#94a3b8;">
          This is an automated message — please do not reply to this email.
        </td></tr>

        <!-- Copyright -->
        <tr><td style="padding:8px 32px 22px;background:#f8fafc;text-align:center;font-size:11px;line-height:1.5;color:#cbd5e1;">
          © Filestor 2026
        </td></tr>

      </table>
    </td></tr>
  </table>
</body>
</html>`;
}

/** Plain-text shell matching the HTML structure. Body is the caller's
 *  text (already terminated with a newline if needed). */
function wrapText(body: string): string {
  return [
    body.trimEnd(),
    "",
    "Sincerely,",
    "",
    "Filestor",
    "Files, simply yours.",
    "",
    "—",
    "Contact us: support@filestor.com",
    "Terms: https://filestor.com/terms",
    "Privacy: https://filestor.com/privacy",
    "",
    "This is an automated message — please do not reply to this email.",
    "",
    "© Filestor 2026",
  ].join("\n");
}

/** Verification code email — sent when a user starts the signup wizard. */
export function renderVerificationCodeEmail(code: string): RenderedEmail {
  const safeCode = escapeHtml(code);
  const bodyHtml = `
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.55;color:#334155;">
            Enter the below 8-character code in the view where you requested the Filestor verification code.
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:8px 0 20px;">
              <div style="display:inline-block;padding:22px 36px;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:10px;font-family:'SFMono-Regular',ui-monospace,Menlo,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:0.4em;color:#0f172a;">
                ${safeCode}
              </div>
            </td></tr>
          </table>
          <p style="margin:8px 0 28px;font-size:14px;line-height:1.5;color:#64748b;">
            Please do not share this with anyone. This one-time code is valid only for 10 minutes.
          </p>
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    "Hi,",
    "",
    "Enter the below 8-character code in the view where you requested the Filestor verification code.",
    "",
    code,
    "",
    "Please do not share this with anyone. This one-time code is valid only for 10 minutes.",
  ].join("\n");

  return { html: wrapHtml(bodyHtml), text: wrapText(bodyText) };
}

/** Existing-account notice — sent INSTEAD of a verification code when the
 *  signup wizard is started for an address that already has an account,
 *  so the anonymous wizard's response never reveals registration (SEC-12,
 *  docs/design/security-signup-verification-enumeration.md). Carries no
 *  code: it only points the owner at sign-in / Forgot password. */
export function renderExistingAccountEmail(loginUrl: string): RenderedEmail {
  const safeUrl = escapeHtml(loginUrl);
  const bodyHtml = `
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.55;color:#334155;">
            Someone started signing up for Filestor with this email address, but you already have a Filestor account.
            Sign in instead — if you don't remember your password, use "Forgot password" on the sign-in page.
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:8px 0 20px;">
              <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;background:#2563eb;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">Sign in to Filestor</a>
            </td></tr>
          </table>
          <p style="margin:8px 0 28px;font-size:14px;line-height:1.5;color:#64748b;">
            If this wasn't you, you can safely ignore this email — nothing about your account has changed.
          </p>
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    "Hi,",
    "",
    "Someone started signing up for Filestor with this email address, but you already have a Filestor account.",
    "Sign in instead — if you don't remember your password, use \"Forgot password\" on the sign-in page.",
    "",
    loginUrl,
    "",
    "If this wasn't you, you can safely ignore this email — nothing about your account has changed.",
  ].join("\n");

  return { html: wrapHtml(bodyHtml), text: wrapText(bodyText) };
}

/** Password-reset email — sent when the user uses Forgot password.
 *  Mirrors the verification-code email's tone and chrome; replaces the
 *  code block with a primary "Reset password" button. */
export function renderResetPasswordEmail(url: string): RenderedEmail {
  const safeUrl = escapeHtml(url);
  const bodyHtml = `
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.55;color:#334155;">
            Click the button below to reset your Filestor password. This link is valid for one hour.
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:8px 0 20px;">
              <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;background:#2563eb;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">Reset password</a>
            </td></tr>
          </table>
          <p style="margin:8px 0 16px;font-size:13px;line-height:1.5;color:#64748b;">
            Or copy and paste this link into your browser:<br>
            <a href="${safeUrl}" style="color:#2563eb;text-decoration:none;word-break:break-all;">${safeUrl}</a>
          </p>
          <p style="margin:8px 0 28px;font-size:14px;line-height:1.5;color:#64748b;">
            If you didn't request this, you can safely ignore this email — your password won't change.
          </p>
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    "Hi,",
    "",
    "Click the link below to reset your Filestor password. This link is valid for one hour.",
    "",
    url,
    "",
    "If you didn't request this, you can safely ignore this email — your password won't change.",
  ].join("\n");

  return { html: wrapHtml(bodyHtml), text: wrapText(bodyText) };
}

/** Organization-invitation email — sent when a workspace owner invites a
 *  new member via the org admin UI. Mirrors the verification-code /
 *  password-reset email's chrome and tone. Body shows WHO is inviting,
 *  WHICH workspace, WHAT role, a primary CTA button, a copy-paste fallback
 *  link, and the expiry. The recipient's identity (their email) is
 *  implicit (it's the To: address) so we don't repeat it back. */
export function renderInvitationEmail(opts: {
  inviterName: string;
  /** Optional — falls back to "a teammate" when the inviter's name
   *  isn't populated on the user record (rare in practice but possible
   *  for older accounts). */
  inviterEmail: string | null;
  organizationName: string;
  /** "viewer" | "editor" | "admin" — passed through to the body copy as
   *  "as a viewer" etc. We don't validate; the org plugin gates this. */
  role: string;
  acceptUrl: string;
  /** ISO-8601 expiration timestamp. Better Auth defaults invitations to
   *  7 days; this lets the email show a real date instead of a generic
   *  "expires soon" so the invitee can plan around it. */
  expiresAt: string | null;
}): RenderedEmail {
  const safeUrl = escapeHtml(opts.acceptUrl);
  const safeInviter = escapeHtml(opts.inviterName || "A teammate");
  const safeInviterEmail = opts.inviterEmail ? escapeHtml(opts.inviterEmail) : null;
  const safeOrg = escapeHtml(opts.organizationName);
  const safeRole = escapeHtml(opts.role || "member");
  const expiryText = opts.expiresAt ? formatExpiry(opts.expiresAt) : null;
  const safeExpiry = expiryText ? escapeHtml(expiryText) : null;

  const inviterIdentity = safeInviterEmail
    ? `<strong>${safeInviter}</strong> (${safeInviterEmail})`
    : `<strong>${safeInviter}</strong>`;

  const bodyHtml = `
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#334155;">
            ${inviterIdentity} has invited you to join <strong>${safeOrg}</strong> on Filestor as a <strong>${safeRole}</strong>.
          </p>
          <p style="margin:0 0 28px;font-size:15px;line-height:1.55;color:#334155;">
            Click the button below to create your account and join the workspace. You'll be able to sign up with Google or with a username and password.
          </p>
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:8px 0 20px;">
              <a href="${safeUrl}" style="display:inline-block;padding:14px 28px;background:#2563eb;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;">Accept invitation</a>
            </td></tr>
          </table>
          <p style="margin:8px 0 16px;font-size:13px;line-height:1.5;color:#64748b;">
            Or copy and paste this link into your browser:<br>
            <a href="${safeUrl}" style="color:#2563eb;text-decoration:none;word-break:break-all;">${safeUrl}</a>
          </p>
          ${safeExpiry ? `<p style="margin:8px 0 16px;font-size:14px;line-height:1.5;color:#64748b;">This invitation expires ${safeExpiry}.</p>` : ""}
          <p style="margin:8px 0 28px;font-size:14px;line-height:1.5;color:#64748b;">
            If you weren't expecting this invitation, you can safely ignore this email.
          </p>
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const inviterIdentityText = opts.inviterEmail
    ? `${opts.inviterName || "A teammate"} (${opts.inviterEmail})`
    : (opts.inviterName || "A teammate");
  const bodyText = [
    "Hi,",
    "",
    `${inviterIdentityText} has invited you to join ${opts.organizationName} on Filestor as a ${opts.role || "member"}.`,
    "",
    "Click the link below to create your account and join the workspace. You'll be able to sign up with Google or with a username and password.",
    "",
    opts.acceptUrl,
    "",
    ...(expiryText ? [`This invitation expires ${expiryText}.`, ""] : []),
    "If you weren't expecting this invitation, you can safely ignore this email.",
  ].join("\n");

  return { html: wrapHtml(bodyHtml), text: wrapText(bodyText) };
}

/** Billing receipt email — sent for signup's first paid invoice, renewal
 * invoices, and immediate paid plan changes. Uses the same Filestor
 * chrome as invitation/auth emails so billing receipts do not look like
 * they came from a separate product. */
export function renderPaymentReceiptEmail(opts: {
  customerName: string | null;
  amountPaid: number;
  currency: string;
  invoiceNumber: string | null;
  invoiceCreated: number;
  hostedInvoiceUrl: string | null;
  isInitialPayment: boolean;
  isPlanChange?: boolean;
}): RenderedEmail & { subject: string } {
  const amountText = formatAmount(opts.amountPaid, opts.currency);
  const heading = opts.isInitialPayment
    ? `Welcome to ${BRAND} — your subscription is active`
    : opts.isPlanChange
      ? `${BRAND} - plan updated`
      : `${BRAND} receipt — payment received`;
  const messageHtml = opts.isInitialPayment
    ? `Welcome to ${BRAND}! Thanks for subscribing. Your payment of <strong>${amountText}</strong> has been received and your workspace is active.`
    : opts.isPlanChange
      ? `Your subscription plan has been updated. We've received your payment of <strong>${amountText}</strong>.`
      : `Your subscription has renewed. We've received your payment of <strong>${amountText}</strong>.`;
  const messageText = opts.isInitialPayment
    ? `Welcome to ${BRAND}! Thanks for subscribing. Your payment of ${amountText} has been received and your workspace is active.`
    : opts.isPlanChange
      ? `Your subscription plan has been updated. We've received your payment of ${amountText}.`
      : `Your ${BRAND} subscription has renewed. We've received your payment of ${amountText}.`;

  const bodyHtml = `
          ${opts.isInitialPayment || opts.isPlanChange ? "" : `<h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;color:#0f172a;">${escapeHtml(heading)}</h1>`}
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.55;color:#334155;">
            ${messageHtml}
          </p>
          ${opts.hostedInvoiceUrl ? invoiceLinkHtml(opts.hostedInvoiceUrl) : ""}
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    "Hi,",
    "",
    messageText,
    "",
    opts.hostedInvoiceUrl ? `View invoice on Stripe: ${opts.hostedInvoiceUrl}` : "",
    opts.hostedInvoiceUrl ? `Or copy and paste this link into your browser: ${opts.hostedInvoiceUrl}` : "",
  ].filter(Boolean).join("\n");

  return {
    subject: heading,
    html: wrapHtml(bodyHtml),
    text: wrapText(bodyText),
  };
}

/** Billing cancellation confirmation — shares the same chrome as auth and
 * invitation emails while keeping billing-specific copy in one template
 * module. */
export function renderCancellationEmail(opts: {
  customerName: string | null;
  latestInvoiceUrl: string | null;
  accessEndsAtEpochSeconds: number | null;
}): RenderedEmail & { subject: string } {
  const heading = `Your ${BRAND} subscription has been canceled`;
  const greeting = opts.customerName ? escapeHtml(opts.customerName.split(" ")[0]) : "there";
  const accessEndsHtml = opts.accessEndsAtEpochSeconds
    ? `You'll keep access through <strong>${escapeHtml(new Date(opts.accessEndsAtEpochSeconds * 1000).toUTCString())}</strong>.`
    : `Your subscription has been canceled.`;
  const accessEndsText = opts.accessEndsAtEpochSeconds
    ? `You'll keep access through ${new Date(opts.accessEndsAtEpochSeconds * 1000).toUTCString()}.`
    : `Your ${BRAND} subscription has been canceled.`;
  const invoiceUrl = opts.latestInvoiceUrl;

  const bodyHtml = `
          <h1 style="margin:0 0 16px;font-size:22px;line-height:1.25;color:#0f172a;">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi ${greeting},</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#334155;">${accessEndsHtml}</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#334155;">
            If you canceled within 30 days of starting your subscription, we've issued a refund for the plan portion of your payment. The service charge is non-refundable. The refund will appear on your card statement within 5–10 business days.
          </p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.55;color:#334155;">
            Changed your mind? Sign back in to restart your subscription any time.
          </p>
          ${invoiceUrl ? `
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
            <tr><td align="center" style="padding:2px 0 20px;">
              ${ctaButtonHtml(invoiceUrl, "View invoice & refund details")}
            </td></tr>
          </table>` : ""}
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    `Hi ${opts.customerName ? opts.customerName.split(" ")[0] : "there"},`,
    "",
    accessEndsText,
    "",
    "If you canceled within 30 days of starting your subscription, we've issued a refund for the plan portion of your payment. The service charge is non-refundable. The refund will appear on your card statement within 5–10 business days.",
    "",
    "Changed your mind? Sign back in to restart your subscription any time.",
    "",
    opts.latestInvoiceUrl ? `View invoice & refund details: ${opts.latestInvoiceUrl}` : "",
  ].filter(Boolean).join("\n");

  return {
    subject: heading,
    html: wrapHtml(bodyHtml),
    text: wrapText(bodyText),
  };
}

/** Downgrade scheduling confirmation — sent when a Team owner schedules
 * Individual for the next billing cycle. This is distinct from
 * cancellation: access remains Team through the already-paid period. */
export function renderDowngradeScheduledEmail(opts: {
  effectiveAt: string;
}): RenderedEmail & { subject: string } {
  return renderPlanUpdateEmail(opts.effectiveAt, false);
}

/** Downgrade cancellation confirmation — sent when an owner cancels a
 * previously scheduled Team → Individual downgrade. */
export function renderDowngradeCancelledEmail(opts: {
  effectiveAt: string;
}): RenderedEmail & { subject: string } {
  return renderPlanUpdateEmail(opts.effectiveAt, true);
}

function renderPlanUpdateEmail(
  effectiveAt: string,
  cancelled: boolean,
): RenderedEmail & { subject: string } {
  const heading = `${BRAND} - plan updated`;
  const effectiveDate = new Date(effectiveAt);
  const effectiveText = Number.isNaN(effectiveDate.getTime()) ? effectiveAt : formatDayMonthYear(effectiveDate);
  const safeEffective = escapeHtml(effectiveText);
  const messageHtml = cancelled
    ? `Your plan scheduled to be downgraded from Team plan to Individual plan on ${safeEffective} has been cancelled.`
    : `Your plan is scheduled to be downgraded from Team plan to Individual plan on ${safeEffective}.`;
  const messageText = cancelled
    ? `Your plan scheduled to be downgraded from Team plan to Individual plan on ${effectiveText} has been cancelled.`
    : `Your plan is scheduled to be downgraded from Team plan to Individual plan on ${effectiveText}.`;

  const bodyHtml = `
          <p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#0f172a;">Hi,</p>
          <p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#334155;">
            ${messageHtml}
          </p>
          <p style="margin:0 0 4px;font-size:15px;line-height:1.55;color:#0f172a;">Sincerely,</p>
          <p style="margin:0;font-size:15px;line-height:1.55;color:#0f172a;font-weight:600;">Filestor</p>`;

  const bodyText = [
    "Hi,",
    "",
    messageText,
  ].filter(Boolean).join("\n");

  return {
    subject: heading,
    html: wrapHtml(bodyHtml),
    text: wrapText(bodyText),
  };
}

function formatDayMonthYear(date: Date): string {
  const day = date.toLocaleDateString("en-US", { day: "2-digit", timeZone: "UTC" });
  const month = date.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  const year = date.toLocaleDateString("en-US", { year: "numeric", timeZone: "UTC" });
  return `${day} ${month} ${year}`;
}

/** Format an ISO-8601 expiry into "on Mon, May 23 at 4:30 PM UTC" so the
 *  email shows a real, time-zone-stamped date the invitee can plan
 *  around. UTC is used deliberately: we don't know the recipient's TZ
 *  and a UTC label is unambiguous (the alternative would be a relative
 *  "in 7 days" which becomes wrong the moment the email sits in a
 *  spam folder for an hour). */
function formatExpiry(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "soon";
  const day = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return `on ${day} at ${time} UTC`;
}

/** Receipts never echo text submitted through the public support form. */
export function renderSupportReceipt(number: number, url: string, token?: string): RenderedEmail {
  const details = [["Your Case Number", String(number)]];
  if (token) details.push(["Your Access Token", token]);
  const instruction = token
    ? "Save your case number and private access token. Use them with this email address to track your ticket."
    : "Sign in to see your ticket and reply.";
  const title = "We received your request";
  const thanks = "Thank you for contacting Filestor Support.";
  const ignore = "If you did not submit this request, you can safely ignore this email.";
  const blocks = details.map(([label, value]) => `
    <div style="margin:16px 0;padding:16px;background:#f4f4f5;border-radius:8px;text-align:center;">
      <p style="margin:0 0 4px;font-size:13px;color:#52525b;">${label}</p>
      <p style="margin:0;font-size:${label === "Your Case Number" ? 22 : 16}px;font-weight:700;color:#0f172a;word-break:break-all;">${escapeHtml(value)}</p>
    </div>`).join("");
  return {
    text: wrapText([title, thanks, ...details.map(([label, value]) => label + "\n" + value), instruction, url, ignore].join("\n\n")),
    html: wrapHtml(`<h1 style="font-size:22px;">${title}</h1><p>${thanks}</p>${blocks}<p>${instruction}</p>
      ${ctaButtonHtml(url, token ? "Track a Ticket" : "View Ticket")}<p style="font-size:12px;">${ignore}</p>`),
  };
}

export function renderSupportAlert(number: number, url: string): RenderedEmail {
  const title = `New support ticket ${number}`;
  return { text: wrapText(title + "\n\n" + url), html: wrapHtml(`<p>${title}</p>${ctaButtonHtml(url, "View Ticket")}`) };
}
