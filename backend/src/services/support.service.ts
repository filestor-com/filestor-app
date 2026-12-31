import { randomBytes, randomUUID } from "node:crypto";
import { sha256Hex } from "../utils/crypto";
import { normalizeEmail } from "../utils/identity";
import {
  activeTicket, SUPPORT_LIMITS as limits, type SupportDraft, type SupportFile,
  type SupportStatus, type SupportFilter, type SupportLookup,
} from "@filestor/shared/contracts";
import { isAppAdmin, type AppAdminActor } from "../security";
import { DomainError, ForbiddenError, NotFoundError, ValidationError } from "./errors";

export type SupportActor = AppAdminActor & { user: { id: string; name: string; email: string }; staff: boolean };
type Contact = { name: string; email: string };
type NewTicket = SupportDraft & Contact & { ownerId: string | null; guestDigest: string | null };
export type TicketRow = SupportDraft & Contact & {
  number: number; status: SupportStatus; createdAt: Date; updatedAt: Date;
};
type Reply = { id: string; fromSupport: boolean; message: string };
type Attachment = SupportFile & { data: Buffer };
export type Thread = {
  ticket: TicketRow & { guest: boolean };
  replies: (Reply & { createdAt: Date; staffAuthor?: Contact })[];
  files: (SupportFile & { replyId: string | null })[];
};
export type Audience = { ownerId: string | null; includeStaffAuthor: boolean } | { includeStaffAuthor: false; email: string; digest: string; cutoff: Date; active: SupportStatus[] };
export type Changes = {
  edit?: SupportDraft;
  status?: SupportStatus;
  reply?: Reply & { staffAuthorId: string | null };
  files?: Attachment[];
};

export interface SupportRepository {
  create(ticket: NewTicket, files: Attachment[]): Promise<number>;
  list(ownerId: string | null, statuses: SupportStatus[], search: string, offset: number, take: number): Promise<{
    rows: (Omit<TicketRow, "message"> & { attachmentCount: number })[];
    counts: { status: SupportStatus; total: number }[];
  }>;
  thread(number: number, audience: Audience): Promise<Thread | null>;
  download(number: number, audience: Audience, id: string): Promise<Attachment | null>;
  update(number: number, audience: Audience, decide: (thread: Thread) => Changes): Promise<boolean>;
}

function required(value: string) {
  if (!value.trim() || value.includes("\0")) throw new ValidationError("Enter valid ticket details.");
  return value.trim();
}

function draft(input: SupportDraft) {
  return { category: input.category, subject: required(input.subject), message: required(input.message) };
}

async function attachments(files: File[]) {
  if (files.length > limits.files || files.some(file => !file.size || file.size > limits.fileBytes)) {
    throw new ValidationError("Attach up to five non-empty files of 10 MiB each.");
  }
  return Promise.all(files.map(async file => ({
    id: randomUUID(), size: file.size, data: Buffer.from(await file.arrayBuffer()),
    name: Array.from(file.name.replace(/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "_")).slice(0, 200).join("") || "attachment",
  })));
}

function checkCapacity(thread: Thread, files: Attachment[]) {
  const all = [...thread.files, ...files];
  if (all.length > limits.ticketFiles || all.reduce((n, f) => n + f.size, 0) > limits.ticketBytes) {
    throw new ValidationError("A ticket can contain up to 25 files and 50 MiB in total.");
  }
}

export class SupportService {
  constructor(
    private readonly repo: SupportRepository,
    private readonly authEnabled: boolean,
    private readonly confirm: (to: string, number: number, token?: string) => Promise<void>,
  ) {}

  private audience(actor: SupportActor) {
    if (!this.authEnabled || actor.principal?.kind !== "session" || actor.principal.impersonated !== false
        || (actor.staff && !isAppAdmin(actor))) throw new ForbiddenError();
    return { ownerId: actor.staff ? null : actor.user.id, includeStaffAuthor: actor.staff };
  }

  private reader(actor: SupportActor | SupportLookup): Audience {
    if ("user" in actor) return this.audience(actor);
    return {
      includeStaffAuthor: false, email: normalizeEmail(actor.email), digest: sha256Hex(actor.token),
      active: ["open", "in-progress"], cutoff: new Date(Date.now() - 30 * 86400_000),
    };
  }

  async create(actor: SupportActor | null, guest: Contact | undefined, input: SupportDraft, uploads: File[]) {
    if (actor) this.audience(actor);
    if (actor?.staff || Boolean(actor) === Boolean(guest)) throw new ForbiddenError();
    const contact = actor?.user ?? guest!;
    const token = actor ? undefined : randomBytes(32).toString("hex");
    const ticket = {
      ...draft(input), name: required(contact.name), email: normalizeEmail(contact.email),
      ownerId: actor?.user.id ?? null, guestDigest: token ? sha256Hex(token) : null,
    };
    const number = await this.repo.create(ticket, await attachments(uploads));
    // The ticket is committed. A notification failure must not cause a duplicate submission.
    let emailed = true;
    try { await this.confirm(ticket.email, number, token); } catch { emailed = false; }
    return { number, token, emailed };
  }

  async list(actor: SupportActor, filter: SupportFilter, search: string, page: number) {
    const { ownerId } = this.audience(actor);
    const statuses: SupportStatus[] = filter === "all" ? ["open", "in-progress", "resolved", "closed"]
      : filter === "active" ? ["open", "in-progress"]
      : filter === "done" ? ["resolved", "closed"] : [filter];
    const size = actor.staff ? 200 : 50;
    const results = await this.repo.list(ownerId, statuses, search.trim(), (page - 1) * size, size + 1);
    return { rows: results.rows.slice(0, size), counts: results.counts, hasMore: results.rows.length > size };
  }

  async read(actor: SupportActor | SupportLookup, number: number) {
    const thread = await this.repo.thread(number, this.reader(actor));
    if (!thread) throw new NotFoundError("Ticket not found. Check your access details.");
    return thread;
  }

  async download(actor: SupportActor | SupportLookup, number: number, id: string) {
    const file = await this.repo.download(number, this.reader(actor), id);
    if (!file) throw new NotFoundError();
    return file;
  }

  private async change(actor: SupportActor, number: number, decide: (thread: Thread) => Changes) {
    if (!await this.repo.update(number, this.audience(actor), decide)) throw new NotFoundError();
  }

  async edit(actor: SupportActor, number: number, input: SupportDraft, uploads: File[]) {
    if (actor.staff) throw new ForbiddenError();
    const files = await attachments(uploads);
    return this.change(actor, number, thread => {
      if (!activeTicket(thread.ticket.status)) throw new DomainError("This ticket is no longer open.", 409);
      checkCapacity(thread, files);
      if (files.length && files.length + thread.files.filter(file => file.replyId === null).length > limits.files) {
        throw new ValidationError("Maximum 5 attachments allowed.");
      }
      return { edit: draft(input), files };
    });
  }

  async reply(actor: SupportActor, number: number, message: string, uploads: File[]) {
    this.audience(actor);
    const files = await attachments(uploads);
    return this.change(actor, number, thread => {
      if (thread.replies.length >= limits.replies) throw new ValidationError("This ticket has reached 200 replies.");
      checkCapacity(thread, files);
      const text = files.length && !message.trim() ? "" : required(message);
      return {
        reply: { id: randomUUID(), fromSupport: actor.staff, staffAuthorId: actor.staff ? actor.user.id : null, message: text },
        files,
      };
    });
  }

  status(actor: SupportActor, number: number, status: SupportStatus) {
    return this.change(actor, number, ({ ticket }) => {
      if (!actor.staff && (status !== "closed" || !activeTicket(ticket.status))) throw new ForbiddenError();
      return status === ticket.status ? {} : { status };
    });
  }
}
