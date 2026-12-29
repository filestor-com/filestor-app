/** Outbound email payload. The Cloudflare REST API enforces that `from` is
 *  one of the verified-sender addresses for the account, so callers can't
 *  smuggle in an arbitrary identity — but the sender STRING itself comes
 *  from our config rather than the Cloudflare side, unlike the legacy
 *  Worker setup that hardcoded it. */
export type OutboundEmail = {
  to: string;
  subject: string;
  text: string;
  html: string;
};

/** Thrown when the env vars required for production email delivery aren't
 *  set. The signup-verification routes catch this and surface a 503 with a
 *  clear hint so we don't paper over a misconfigured deploy. */
export class EmailDispatcherUnconfiguredError extends Error {
  constructor(detail?: string) {
    super(
      "Email delivery is not configured. Set CLOUDFLARE_ACCOUNT_ID, " +
        "CLOUDFLARE_API_TOKEN, and FROM_EMAIL in the backend env." +
        (detail ? ` (${detail})` : ""),
    );
    this.name = "EmailDispatcherUnconfiguredError";
  }
}

export class EmailDispatcherError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailDispatcherError";
  }
}

/** Resolved Cloudflare email-sending config. Built once per call so env
 *  changes between calls (e.g. in tests) take effect immediately — there
 *  is no module-level cache. */
type CloudflareEmailConfig = {
  accountId: string;
  apiToken: string;
  from: string;
};

/** Read the three env vars the REST API call needs. Throws
 *  EmailDispatcherUnconfiguredError if any is missing — callers handle
 *  that distinctly from runtime delivery failures. */
export function getCloudflareEmailConfig(): CloudflareEmailConfig {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
  const apiToken = process.env.CLOUDFLARE_API_TOKEN;
  const from = process.env.FROM_EMAIL;
  if (!accountId) throw new EmailDispatcherUnconfiguredError("CLOUDFLARE_ACCOUNT_ID");
  if (!apiToken) throw new EmailDispatcherUnconfiguredError("CLOUDFLARE_API_TOKEN");
  if (!from) throw new EmailDispatcherUnconfiguredError("FROM_EMAIL");
  return { accountId, apiToken, from };
}

/** Pure URL builder. Exported so tests can assert the exact endpoint
 *  rather than depending on the string format inside `sendEmail`. */
export function cloudflareEmailEndpoint(accountId: string): string {
  return `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/email/sending/send`;
}

/** Shape of the Cloudflare REST response we care about. The full schema
 *  has more fields (timing info, message IDs) we don't currently consume. */
type CloudflareEmailResponse = {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: {
    delivered?: string[];
    queued?: string[];
    permanent_bounces?: string[];
  } | null;
};

/** Pure: given an HTTP status + parsed JSON body, decide whether the
 *  request succeeded. Throws EmailDispatcherError describing the failure
 *  otherwise. Pulled out so the success/failure logic is unit-testable
 *  without mocking `fetch`. */
export function assertCloudflareEmailSuccess(
  status: number,
  body: CloudflareEmailResponse | null,
  _recipient: string,
): void {
  // Cloudflare returns 4xx/5xx on auth/quota issues with `success: false`
  // in the body. Take both signals into account — `success: true` with a
  // 200 is the only happy path.
  if (status < 200 || status >= 300 || !body || body.success === false) {
    const errMsg = body?.errors?.[0]?.message ?? `HTTP ${status}`;
    throw new EmailDispatcherError(`Cloudflare email API rejected the send: ${errMsg}`);
  }
  const result = body.result;
  if (!result) {
    throw new EmailDispatcherError("Cloudflare email API returned a success without a result block");
  }
  // `permanent_bounces` is the only hard-failure signal we can rely on
  // from the synchronous response. The `delivered` / `queued` arrays are
  // OFTEN empty even on a successful queue-for-async-delivery — Cloudflare
  // doesn't always echo the recipient back through the REST API, and we
  // confirmed empirically that an empty-arrays response can still result
  // in successful inbox delivery. Treat `success: true` + no permanent
  // bounce as accepted; the actual deliverability is observable in the
  // Cloudflare Email log dashboard, not in this response body.
  if (result.permanent_bounces && result.permanent_bounces.length > 0) {
    throw new EmailDispatcherError(
      `Cloudflare email API bounced: ${result.permanent_bounces.join(", ")}`,
    );
  }
}

/** Send `email` through Cloudflare's REST API
 *  (`/accounts/<id>/email/sending/send`). The verified sender is taken
 *  from `FROM_EMAIL`; the account is identified by `CLOUDFLARE_ACCOUNT_ID`
 *  and authenticated by `CLOUDFLARE_API_TOKEN` (Bearer header). */
export async function sendEmail(email: OutboundEmail): Promise<void> {
  const { accountId, apiToken, from } = getCloudflareEmailConfig();
  const url = cloudflareEmailEndpoint(accountId);

  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiToken}`,
      },
      body: JSON.stringify({
        to: email.to,
        from,
        subject: email.subject,
        html: email.html,
        text: email.text,
      }),
    });
  } catch (err) {
    throw new EmailDispatcherError(
      `Failed to reach the Cloudflare email API: ${(err as Error).message}`,
    );
  }

  // Body is JSON for both success and error responses per CF's docs, but
  // be lenient — if a CDN intermediary ever rewrote the response we'd
  // rather emit a clean error than a JSON-parse stack trace.
  let parsed: CloudflareEmailResponse | null = null;
  try {
    parsed = (await res.json()) as CloudflareEmailResponse;
  } catch {
    parsed = null;
  }
  assertCloudflareEmailSuccess(res.status, parsed, email.to);
}
