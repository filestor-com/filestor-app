import { Fragment } from "react";
import { Code, P, Pre } from "@/app/docs/_components/docs-components";
import { API_BASE_URL, type ApiArea, type ApiEndpoint, type ApiField, type ApiObject } from "@/app/docs/api/_reference/types";

/** Renders `code` spans written with backticks in reference strings. */
export function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/).map((part, index) =>
        part.startsWith("`") && part.endsWith("`") && part.length > 1
          ? <Code key={index}>{part.slice(1, -1)}</Code>
          : <Fragment key={index}>{part}</Fragment>,
      )}
    </>
  );
}

const METHOD_STYLES: Record<ApiEndpoint["method"], string> = {
  GET: "border-emerald-300 bg-emerald-50 text-emerald-800",
  POST: "border-blue-300 bg-blue-50 text-blue-800",
  PATCH: "border-amber-300 bg-amber-50 text-amber-800",
  PUT: "border-amber-300 bg-amber-50 text-amber-800",
  DELETE: "border-red-300 bg-red-50 text-red-800",
};

export function MethodBadge({ method }: { method: ApiEndpoint["method"] }) {
  return (
    <span className={`inline-block w-16 shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-xs font-semibold ${METHOD_STYLES[method]}`}>
      {method}
    </span>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-border-subtle bg-bg-hover px-2 py-0.5 text-xs font-medium text-text-secondary">
      {children}
    </span>
  );
}

export function FieldTable({ caption, fields }: { caption: string; fields: ApiField[] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-1 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">{caption}</caption>
        <tbody>
          {fields.map((field) => (
            <tr key={field.name} className="border-t border-border-subtle align-top">
              <td className="w-1/3 py-2 pr-4">
                <code className="font-mono text-[0.85em] font-medium text-text-primary">{field.name}</code>
                {field.required && <span className="ml-1.5 text-xs text-red-700">required</span>}
                <div className="mt-0.5 font-mono text-xs text-text-muted">{field.type}</div>
              </td>
              <td className="py-2 leading-6 text-text-secondary"><Inline text={field.description} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Puts each `@` in its own element, so a CDN's email obfuscation can't mistake
 *  `file=@screenshot.png` for an address and rewrite it; copied text is unchanged. */
export function NoEmailObfuscation({ text }: { text: string }) {
  return <>{text.split("@").map((part, index) => <Fragment key={index}>{index > 0 && <span>@</span>}{part}</Fragment>)}</>;
}

/** Single-quotes a shell argument; an embedded `'` becomes `'\''`. */
export const shellQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

/** The curl example: the path's placeholders stay as `{name}` for the reader to fill in. */
export function curlExample(endpoint: ApiEndpoint): string {
  const url = `${API_BASE_URL}${endpoint.path}${endpoint.exampleQuery ? `?${endpoint.exampleQuery}` : ""}`;
  const lines = [`curl${endpoint.method === "GET" ? "" : ` -X ${endpoint.method}`} "${url}"`, `  -H "Authorization: Bearer $FILESTOR_API_TOKEN"`];
  if (endpoint.idempotent) lines.push(`  -H "Idempotency-Key: $(uuidgen)"`);
  for (const header of endpoint.headers ?? []) lines.push(`  -H "${header.name}: ${header.example ?? "…"}"`);
  if (endpoint.bodyType === "multipart") {
    for (const field of endpoint.body ?? []) {
      if (field.type === "file") lines.push(`  -F "${field.name}=@${endpoint.exampleFile ?? "file"}"`);
      else if (endpoint.exampleForm?.[field.name] !== undefined) lines.push(`  -F "${field.name}=${endpoint.exampleForm[field.name]}"`);
    }
  } else if (endpoint.exampleBody !== undefined) {
    lines.push(`  -H "Content-Type: application/json"`, `  -d ${shellQuote(JSON.stringify(endpoint.exampleBody))}`);
  }
  return lines.join(" \\\n");
}

type ParameterIn = "path" | "query" | "header";

/** Path, query and header parameters in one table, as on PostGrip's endpoint cards. */
export function ParameterTable({ params }: { params: { field: ApiField; in: ParameterIn }[] }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-1 text-left text-xs font-semibold uppercase tracking-wide text-text-muted">Parameters</caption>
        <thead>
          <tr className="text-xs text-text-muted">
            <th scope="col" className="py-1.5 pr-4 font-medium">Name</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">In</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">Type</th>
            <th scope="col" className="py-1.5 pr-4 font-medium">Required</th>
            <th scope="col" className="py-1.5 font-medium">Description</th>
          </tr>
        </thead>
        <tbody>
          {params.map(({ field, in: where }) => (
            <tr key={`${where}:${field.name}`} className="border-t border-border-subtle align-top">
              <td className="py-2 pr-4"><code className="font-mono text-[0.85em] font-medium text-text-primary">{field.name}</code></td>
              <td className="py-2 pr-4 text-text-secondary">{where}</td>
              <td className="py-2 pr-4 font-mono text-xs text-text-muted">{field.type}</td>
              <td className="py-2 pr-4 text-text-secondary">{field.required ? "yes" : "no"}</td>
              <td className="py-2 leading-6 text-text-secondary"><Inline text={field.description} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The success status a response line starts with, e.g. `201` in "201 with the new Board". */
export const responseStatus = (response: string) => /^\d{3}/.exec(response)?.[0] ?? null;

/** The area object a response returns: the one its response line names first, if any. */
export function responseObject(endpoint: ApiEndpoint, objects: ApiObject[]): ApiObject | null {
  let first: { object: ApiObject; at: number } | null = null;
  for (const object of objects) {
    const at = endpoint.response.search(new RegExp(`\\b${object.name}\\b`));
    if (at >= 0 && (first === null || at < first.at)) first = { object, at };
  }
  return first?.object ?? null;
}

function Panel({ title, detail, children }: { title: string; detail?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border border-border-subtle p-4">
      <h4 className="text-sm font-semibold text-text-primary">
        {title}
        {detail && <span className="ml-2 font-normal text-text-muted">{detail}</span>}
      </h4>
      {children}
    </div>
  );
}

/** One endpoint as a collapsible card: method, path and title; open, its parameters, request and response panels and curl. */
export function EndpointCard({ endpoint, area }: { endpoint: ApiEndpoint; area: ApiArea }) {
  const params = [
    ...(endpoint.pathParams ?? []).map((field) => ({ field, in: "path" as const })),
    ...(endpoint.query ?? []).map((field) => ({ field, in: "query" as const })),
    ...(endpoint.headers ?? []).map((field) => ({ field, in: "header" as const })),
  ];
  const status = responseStatus(endpoint.response);
  const returned = responseObject(endpoint, area.objects);
  return (
    <details id={endpoint.id} className="group scroll-mt-24 rounded-xl border border-border-subtle bg-bg-primary open:border-border">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-4 py-3 hover:bg-bg-secondary [&::-webkit-details-marker]:hidden">
        <MethodBadge method={endpoint.method} />
        <code className="min-w-0 break-all font-mono text-sm text-text-primary">{endpoint.path}</code>
        <h3 id={`${endpoint.id}-title`} className="text-sm font-normal text-text-secondary sm:ml-auto">{endpoint.title}</h3>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-text-muted transition-transform group-open:rotate-180">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="border-t border-border-subtle px-4 pb-4">
        <div className="mt-4 flex flex-wrap gap-2">
          {endpoint.scopes.length === 0 && <Chip>Any valid token</Chip>}
          {endpoint.scopes.map((scope) => <Chip key={scope}>Scope <code className="font-mono">{scope}</code></Chip>)}
          {endpoint.idempotent && <Chip>Idempotency-Key required</Chip>}
          {endpoint.approval && <Chip>Needs approval in the app</Chip>}
        </div>
        <P><Inline text={endpoint.summary} /></P>
        {endpoint.notes?.map((note) => <P key={note}><Inline text={note} /></P>)}
        {params.length > 0 && <ParameterTable params={params} />}
        <div className={`mt-5 grid items-start gap-4 ${endpoint.body ? "lg:grid-cols-2" : ""}`}>
          {endpoint.body && (
            <Panel title="Request body" detail={endpoint.bodyType === "multipart" ? "multipart/form-data" : "application/json"}>
              <FieldTable caption="Fields" fields={endpoint.body} />
            </Panel>
          )}
          <Panel title="Success response" detail={status ?? undefined}>
            <p className="mt-2 text-sm leading-6 text-text-secondary"><Inline text={endpoint.response} /></p>
            {returned && (
              <>
                <p className="mt-3 text-sm text-text-secondary">
                  <a className="font-medium text-accent underline underline-offset-2" href={`#object-${returned.name.toLowerCase()}`}>{returned.name}</a> object
                </p>
                <FieldTable caption="Fields" fields={returned.fields} />
              </>
            )}
          </Panel>
        </div>
        <Pre><NoEmailObfuscation text={curlExample(endpoint)} /></Pre>
      </div>
    </details>
  );
}

export function ObjectSection({ object }: { object: ApiObject }) {
  const id = `object-${object.name.toLowerCase()}`;
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="mt-8 scroll-mt-28">
      <h3 id={`${id}-title`} className="text-base font-semibold text-text-primary">{object.name}</h3>
      <P><Inline text={object.description} /></P>
      <FieldTable caption="Fields" fields={object.fields} />
    </section>
  );
}
