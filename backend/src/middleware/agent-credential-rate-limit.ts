import { maybeRateLimit } from "../security";

/** One address budget for every agent-secret HTTP exchange. It must run
 * before credential lookup, and IDs/secrets must never select the bucket. */
export function createAgentCredentialRateLimiter(): (request: Request) => Response | null {
  const override = Number(process.env.RATE_LIMIT_AGENT_CREDENTIAL_MAX);
  const max = Number.isSafeInteger(override) && override > 0 ? override : 60;
  return (request) => maybeRateLimit(request, "agent-credential", 60_000, max);
}
