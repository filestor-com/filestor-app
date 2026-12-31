import { CONTEXT_MAX_LENGTH, CONTEXT_MAX_PRIORITY, CONTEXT_TYPES } from "@filestor/shared/contracts";
import { t } from "elysia";
export const type = t.Union(CONTEXT_TYPES.map(name => t.Literal(name)));
export const uuid = t.String({ format: "uuid" });
export const params = t.Object({ id: uuid });
export const identifier = t.String({ minLength: 1, maxLength: 256 });
export const expected = t.Object({ userId: identifier, organizationId: identifier }, { additionalProperties: false });
export const entry = t.Object({
  type, priority: t.Integer({ minimum: 1, maximum: CONTEXT_MAX_PRIORITY }),
  instruction: t.String({ minLength: 1, maxLength: CONTEXT_MAX_LENGTH }),
}, { additionalProperties: false });
