// GitHub webhook deliveries (docs/design/board-github.md § G3 contract,
// Ingress). Pure: a closed validator per accepted event that keeps only
// identity — action, installation, repository, the subject's ID and number
// and its source update time. Titles, bodies, names and logins are never
// read into the result.
import { GITHUB_DELIVERY_EVENTS, type GitHubDeliveryEvent, type GitHubDeliveryFacts, type GitHubDeliverySubject } from "./board-github-ports";

export class GitHubDeliveryInvalid extends Error {
  constructor(message = "Invalid GitHub delivery") {
    super(message);
    this.name = "GitHubDeliveryInvalid";
  }
}

const DELIVERY_ID = /^[A-Za-z0-9-]{1,64}$/;
const ACTION = /^[a-z_]{1,40}$/;
const MAX_REPOSITORY_IDS = 1_000;

type Json = Record<string, unknown>;
const object = (value: unknown): Json | null => (value !== null && typeof value === "object" && !Array.isArray(value) ? value as Json : null);
function id(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) throw new GitHubDeliveryInvalid();
  return value;
}
const optionalId = (value: unknown): number | null => (value === undefined || value === null ? null : id(value));
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0 || value > 2_147_483_647) throw new GitHubDeliveryInvalid();
  return value;
}
function time(value: unknown): Date | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > 40) throw new GitHubDeliveryInvalid();
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new GitHubDeliveryInvalid();
  return parsed;
}
function sha(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{40}$/.test(value)) throw new GitHubDeliveryInvalid();
  return value;
}
function child(body: Json, name: string): Json {
  const value = object(body[name]);
  if (!value) throw new GitHubDeliveryInvalid();
  return value;
}

export function isGitHubDeliveryEvent(event: string): event is GitHubDeliveryEvent {
  return (GITHUB_DELIVERY_EVENTS as readonly string[]).includes(event);
}

export function validDeliveryId(deliveryId: string | null): deliveryId is string {
  return deliveryId !== null && DELIVERY_ID.test(deliveryId);
}

/**
 * The delivery's identity, or `ignored` for a delivery the inbox doesn't
 * keep (a comment on a pull request is P2b's business through its own
 * events). Throws `GitHubDeliveryInvalid` on a body that doesn't have the
 * event's shape.
 */
export function parseGitHubDelivery(deliveryId: string, event: GitHubDeliveryEvent, raw: unknown): GitHubDeliveryFacts | "ignored" {
  const body = object(raw);
  if (!body) throw new GitHubDeliveryInvalid();
  const action = body.action === undefined ? null : body.action;
  if (action !== null && (typeof action !== "string" || !ACTION.test(action))) throw new GitHubDeliveryInvalid();
  const installation = object(body.installation);
  // Only GitHub App deliveries name their installation.
  if (!installation) return "ignored";
  const facts = (subjectKind: GitHubDeliverySubject, subject: { id?: number | null; number?: number | null; updatedAt?: Date | null; sha?: string | null } = {},
    repositoryIds: number[] = []): GitHubDeliveryFacts => ({
    deliveryId, event, action: action as string | null, installationId: id(installation.id),
    repositoryId: optionalId(object(body.repository)?.id), repositoryIds,
    subjectKind, subjectId: subject.id ?? null, subjectNumber: subject.number ?? null, subjectSha: subject.sha ?? null, sourceUpdatedAt: subject.updatedAt ?? null,
  });
  const repository = (): Json => child(body, "repository");

  switch (event) {
    case "installation":
      return facts("installation", { id: id(installation.id) });
    case "installation_repositories": {
      const removed = body.repositories_removed === undefined ? [] : body.repositories_removed;
      if (!Array.isArray(removed) || removed.length > MAX_REPOSITORY_IDS) throw new GitHubDeliveryInvalid();
      return facts("repositories", {}, removed.map((r) => id(object(r)?.id)));
    }
    case "repository":
      return facts("repository", { id: id(repository().id) });
    case "issues": {
      repository();
      const issue = child(body, "issue");
      return facts("issue", { id: id(issue.id), number: number(issue.number), updatedAt: time(issue.updated_at) });
    }
    case "issue_comment": {
      repository();
      const issue = child(body, "issue");
      if (issue.pull_request !== undefined && issue.pull_request !== null) return "ignored";
      const comment = child(body, "comment");
      return facts("comment", { id: id(comment.id), number: number(issue.number), updatedAt: time(comment.updated_at) });
    }
    case "label": {
      repository();
      return facts("label", { id: id(child(body, "label").id) });
    }
    case "milestone": {
      repository();
      const milestone = child(body, "milestone");
      return facts("milestone", { id: id(milestone.id), number: number(milestone.number), updatedAt: time(milestone.updated_at) });
    }
    case "pull_request": {
      repository();
      const pr = child(body, "pull_request");
      return facts("pull_request", { id: id(pr.id), number: number(pr.number), updatedAt: time(pr.updated_at) });
    }
    case "pull_request_review": {
      repository();
      const pr = child(body, "pull_request");
      return facts("review", { id: id(child(body, "review").id), number: number(pr.number) });
    }
    case "check_run": {
      repository();
      const run = child(body, "check_run");
      return facts("check", { id: id(run.id), sha: sha(run.head_sha) });
    }
    case "check_suite": {
      repository();
      const suite = child(body, "check_suite");
      return facts("check", { id: id(suite.id), sha: sha(suite.head_sha) });
    }
    case "status":
      repository();
      return facts("status", { id: id(body.id), sha: sha(body.sha), updatedAt: time(body.updated_at) });
  }
}
