// The public API reference's data model (docs/design/public-api-reference.md).
// Pure data with relative imports only: backend/tests/api-docs-reference.test.ts
// imports these files and checks every endpoint against the real route table.

export type ApiMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface ApiField {
  name: string;
  /** A short type, e.g. `string`, `integer`, `"open" | "restricted"`, `string[]`. */
  type: string;
  required?: boolean;
  description: string;
  /** A value for the curl example (headers only). */
  example?: string;
}

export interface ApiEndpoint {
  /** The anchor on the area page; unique within the area. */
  id: string;
  method: ApiMethod;
  /** The server path with `{name}` placeholders, e.g. `/api/boards/{boardId}`. */
  path: string;
  title: string;
  /** Every scope a token needs; empty when any valid token may call it. */
  scopes: string[];
  summary: string;
  pathParams?: ApiField[];
  query?: ApiField[];
  /** JSON fields, or the multipart form fields when `bodyType` is `multipart`. */
  body?: ApiField[];
  bodyType?: "json" | "multipart";
  /** Extra request headers besides Authorization and Idempotency-Key. */
  headers?: ApiField[];
  /** The write requires an `Idempotency-Key` header. */
  idempotent?: boolean;
  /** The route has no request schema and validates its fields by hand, so the
   *  drift test can't compare them: they were checked against the service. */
  handValidated?: boolean;
  /** A person must approve the request in the app before it runs. */
  approval?: boolean;
  /** What a success returns, e.g. "201 with the new Board". */
  response: string;
  notes?: string[];
  /** A representative JSON body for the curl example. */
  exampleBody?: unknown;
  /** For a multipart body: the local file name in the curl example. */
  exampleFile?: string;
  /** For a multipart body: example values of its other form fields. */
  exampleForm?: Record<string, string>;
  /** A representative query string for the curl example, without `?`. */
  exampleQuery?: string;
}

export interface ApiObject {
  /** Also the anchor, lowercased. */
  name: string;
  description: string;
  fields: ApiField[];
}

export interface ApiGroup {
  id: string;
  title: string;
  intro?: string;
  endpoints: ApiEndpoint[];
}

export interface ApiArea {
  slug: string;
  title: string;
  blurb: string;
  intro: string;
  /** Server path prefixes this area owns; every token-capable route under them is documented here. */
  prefixes: string[];
  groups: ApiGroup[];
  objects: ApiObject[];
}

export const API_BASE_URL = "https://app.filestor.com";
