import { t } from "elysia";
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS as limits, SUPPORT_STATUSES } from "@filestor/shared/contracts";
import type { Auth } from "../auth";
import type { SupportService } from "../services/support.service";
import { apiTokenUnavailable } from "./api-token-boundary";

export type SupportDeps = { auth: Auth; service: SupportService; origins: boolean | string[] };
export const scope = {
  userId: t.Optional(t.String({ minLength: 1, maxLength: 200 })),
  staff: t.Optional(t.Union([t.Literal("true"), t.Literal("false")])),
};
export const ticketNumber = t.Numeric({ multipleOf: 1, minimum: 1, maximum: 2147483647 });
export const ticketRoute = { ...apiTokenUnavailable, params: t.Object({ number: ticketNumber }), query: t.Object(scope) };
export const email = t.String({ format: "email", maxLength: 254 });
export const credentials = { email, token: t.String({ minLength: 1, maxLength: 128 }) };
export const statuses = (Object.keys(SUPPORT_STATUSES) as (keyof typeof SUPPORT_STATUSES)[]).map(key => t.Literal(key));
export const reply = {
  message: t.Optional(t.String({ maxLength: limits.message })),
  files: t.Optional(t.Files({ maxItems: limits.files, maxSize: limits.fileBytes })),
};
export const draft = {
  files: reply.files,
  message: t.String({ minLength: 1, maxLength: limits.message }),
  category: t.Union((Object.keys(SUPPORT_CATEGORIES) as (keyof typeof SUPPORT_CATEGORIES)[]).map(key => t.Literal(key))),
  subject: t.String({ minLength: 1, maxLength: limits.subject }),
};
