// GitHub webhook ingress (docs/design/board-github.md § G3 contract,
// Ingress). Verifies the signature over the raw body before anything is
// parsed, keeps a delivery's identity only for the workspaces that need it,
// and re-arms the consumer's job in the same transaction. It never calls
// GitHub and never stores content.
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  GITHUB_INSTALLATION_JOB_KIND, GITHUB_INSTALLATION_JOB_VERSION, GITHUB_PR_REFRESH_JOB_KIND, GITHUB_PR_REFRESH_JOB_VERSION,
  type GitHubDeliveryFacts, type GitHubDeliveryRepository, type GitHubDeliveryUnitOfWork,
} from "./board-github-ports";
import { GitHubDeliveryInvalid, isGitHubDeliveryEvent, parseGitHubDelivery, validDeliveryId } from "./github-webhook-payload";
import { queueDeliverySweep } from "./board-github-delivery-sweep";

export type GitHubWebhookReceipt =
  /** Acknowledged; `stored` deliveries were kept (0 when dropped or a duplicate). */
  | { outcome: "accepted"; stored: number }
  | { outcome: "unauthorized" }
  | { outcome: "invalid" }
  /** No webhook secret: synchronization is off. */
  | { outcome: "disabled" };

export interface GitHubWebhookInput {
  body: string;
  signature: string | null;
  deliveryId: string | null;
  event: string | null;
}

const SIGNATURE = /^sha256=([0-9a-f]{64})$/;
const LIFECYCLE = new Set(["installation", "installation_repositories"]);
/** P2b (board-work-tracking § 3.9): the pull request events and actions a refresh follows. */
const PULL_REQUEST_ACTIONS: Record<string, ReadonlySet<string> | null> = {
  pull_request: new Set(["opened", "edited", "reopened", "closed", "ready_for_review", "converted_to_draft", "synchronize"]),
  pull_request_review: new Set(["submitted", "dismissed"]),
  check_run: new Set(["completed"]),
  check_suite: new Set(["completed"]),
  // A status event has no action.
  status: null,
};

/** The coalesced refresh a pull request delivery asks for, if any. */
function pullRequestTarget(facts: GitHubDeliveryFacts): { key: string; payload: Record<string, unknown> } | null {
  if (!(facts.event in PULL_REQUEST_ACTIONS) || facts.repositoryId === null) return null;
  const actions = PULL_REQUEST_ACTIONS[facts.event];
  if (actions && (facts.action === null || !actions.has(facts.action))) return null;
  if (facts.subjectSha) return { key: `sha:${facts.repositoryId}:${facts.subjectSha}`, payload: { repositoryId: facts.repositoryId, sha: facts.subjectSha } };
  if (facts.subjectNumber !== null) return { key: `pr:${facts.repositoryId}:${facts.subjectNumber}`, payload: { repositoryId: facts.repositoryId, number: facts.subjectNumber } };
  return null;
}

export class BoardGitHubWebhookService {
  constructor(private readonly deps: {
    /** Null leaves the endpoint disabled (503). */
    secret: string | null;
    deliveries: Pick<GitHubDeliveryRepository, "accountsForInstallation">;
    uow: GitHubDeliveryUnitOfWork;
  }) {}

  get enabled(): boolean {
    return this.deps.secret !== null;
  }

  async receive(input: GitHubWebhookInput): Promise<GitHubWebhookReceipt> {
    const secret = this.deps.secret;
    if (secret === null) return { outcome: "disabled" };
    if (!signed(secret, input.body, input.signature)) return { outcome: "unauthorized" };
    if (!validDeliveryId(input.deliveryId) || input.event === null) return { outcome: "invalid" };
    if (!isGitHubDeliveryEvent(input.event)) return { outcome: "accepted", stored: 0 };
    let facts: GitHubDeliveryFacts | "ignored";
    try {
      facts = parseGitHubDelivery(input.deliveryId, input.event, JSON.parse(input.body));
    } catch (error) {
      if (error instanceof SyntaxError || error instanceof GitHubDeliveryInvalid) return { outcome: "invalid" };
      throw error;
    }
    if (facts === "ignored") return { outcome: "accepted", stored: 0 };
    const refresh = pullRequestTarget(facts);
    // Issue events (issues, comments, labels, milestones, repository) fed
    // issue sync, which went with imports (board-github-imports-removed.md).
    if (!LIFECYCLE.has(facts.event) && !refresh) return { outcome: "accepted", stored: 0 };
    let stored = 0;
    for (const account of await this.deps.deliveries.accountsForInstallation(facts.installationId)) {
      if (await this.store(account.organizationId, account.accountId, facts)) stored += 1;
    }
    return { outcome: "accepted", stored };
  }

  /** One workspace: the delivery and its job re-arm commit together. */
  private async store(organizationId: string, accountId: string, facts: GitHubDeliveryFacts): Promise<boolean> {
    if (LIFECYCLE.has(facts.event)) {
      return this.deps.uow.run(async (tx) => {
        if (!await tx.deliveries.insert(organizationId, accountId, facts)) return false;
        await tx.jobs.enqueue({
          organizationId, kind: GITHUB_INSTALLATION_JOB_KIND, payloadVersion: GITHUB_INSTALLATION_JOB_VERSION,
          payload: { accountId }, dedupeKey: `installation:${accountId}`, rearm: true,
        });
        return true;
      });
    }
    // A pull request or check event of any connected repository is kept: a
    // pull request naming a board's key links there (PRLINK-10, as in
    // Linear: connecting GitHub is the one step).
    const refresh = pullRequestTarget(facts);
    if (refresh === null) return false;
    return this.deps.uow.run(async (tx) => {
      if (!await tx.deliveries.insert(organizationId, accountId, facts)) return false;
      // Repository deliveries are swept a week after receipt.
      await queueDeliverySweep(tx.jobs, organizationId, new Date());
      // P2b: one coalesced refresh per pull request or commit, for every
      // board that stores it (§ 3.9).
      await tx.jobs.enqueue({
        organizationId, kind: GITHUB_PR_REFRESH_JOB_KIND, payloadVersion: GITHUB_PR_REFRESH_JOB_VERSION,
        payload: refresh.payload, dedupeKey: refresh.key, rearm: true,
      });
      return true;
    });
  }
}

/** `X-Hub-Signature-256`: HMAC-SHA-256 of the raw body, compared in constant time. */
function signed(secret: string, body: string, header: string | null): boolean {
  const match = header === null ? null : SIGNATURE.exec(header);
  if (!match) return false;
  const expected = createHmac("sha256", secret).update(body, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(match[1]!, "hex"));
}
