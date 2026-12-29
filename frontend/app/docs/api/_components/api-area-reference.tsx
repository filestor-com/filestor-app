import { H2, P } from "@/app/docs/_components/docs-components";
import { EndpointCard, Inline, ObjectSection } from "@/app/docs/api/_components/api-reference";
import { EndpointExplorer, type ExplorerGroup } from "@/app/docs/api/_components/endpoint-explorer";
import { API_BASE_URL, type ApiArea } from "@/app/docs/api/_reference/types";

const panelLink = "font-medium text-accent underline underline-offset-2";

/** Base URL and authentication at the top of every topic page, as on PostGrip's API reference. */
function TopicBasics() {
  return (
    <div className="mt-6 grid gap-4 md:grid-cols-2">
      <section aria-labelledby="base-url-title" className="rounded-xl border border-border-subtle p-5">
        <h2 id="base-url-title" className="text-base font-semibold text-text-primary">Base URL</h2>
        <code className="mt-2 block break-all font-mono text-sm text-accent">{API_BASE_URL}</code>
        <p className="mt-2 text-sm leading-6 text-text-secondary">Every path below starts with <code className="font-mono">/api</code>.</p>
      </section>
      <section aria-labelledby="authentication-title" className="rounded-xl border border-border-subtle p-5">
        <h2 id="authentication-title" className="text-base font-semibold text-text-primary">Authentication</h2>
        <code className="mt-2 block break-all font-mono text-sm text-accent">Authorization: Bearer fst_pat_v1_…</code>
        <p className="mt-2 text-sm leading-6 text-text-secondary">
          Each card lists the scopes its endpoint needs. See <a className={panelLink} href="/docs/api#authenticate">Using the API</a> for
          tokens, <a className={panelLink} href="/docs/api#errors">errors</a>, <a className={panelLink} href="/docs/api#idempotency">idempotency keys</a> and{" "}
          <a className={panelLink} href="/docs/api#revisions">revisions</a>.
        </p>
      </section>
    </div>
  );
}

/** An area page's body: base URL and authentication, the endpoint cards with search and group buttons, then the objects they return.
 *  Cards and intros render here, on the server; the explorer gets only what it filters on. */
export function ApiAreaReference({ area }: { area: ApiArea }) {
  const groups: ExplorerGroup[] = area.groups.map((group) => ({
    id: group.id,
    title: group.title,
    endpoints: group.endpoints.map(({ id, method, path, title, summary, scopes }) => ({ id, method, path, title, summary, scopes })),
  }));
  const intros = Object.fromEntries(area.groups.flatMap((group) => (group.intro ? [[group.id, <P key={group.id}><Inline text={group.intro} /></P>]] : [])));
  const cards = Object.fromEntries(
    area.groups.flatMap((group) => group.endpoints).map((endpoint) => [endpoint.id, <EndpointCard key={endpoint.id} endpoint={endpoint} area={area} />]),
  );
  return (
    <>
      <P><Inline text={area.intro} /></P>
      <TopicBasics />
      <EndpointExplorer groups={groups} intros={intros} cards={cards} />
      <H2 id="objects">Objects</H2>
      {area.objects.map((object) => <ObjectSection key={object.name} object={object} />)}
    </>
  );
}
