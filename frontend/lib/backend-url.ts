const DEFAULT_BACKEND_URL = "http://localhost:40000";
const HOSTED_BACKEND_URL = "https://app.filestor.com";
const HOSTED_FRONTEND_HOSTS = new Set(["filestor.com", "www.filestor.com"]);

type ApiProxyTargetOptions = {
  apiProxyUrl?: string | null;
  publicApiUrl?: string | null;
};

function normalizedBackendUrl(value: string | null | undefined): string {
  return (value?.trim() || DEFAULT_BACKEND_URL).replace(/\/+$/, "");
}

function hostnameFromUrl(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function publicBackendUrl(publicApiUrl: string | null | undefined): string {
  const candidate = normalizedBackendUrl(publicApiUrl);
  const host = hostnameFromUrl(candidate);

  if (host && HOSTED_FRONTEND_HOSTS.has(host)) {
    return HOSTED_BACKEND_URL;
  }

  return candidate;
}

export function apiProxyTarget({ apiProxyUrl, publicApiUrl }: ApiProxyTargetOptions): string {
  const explicitProxyUrl = apiProxyUrl?.trim();
  if (explicitProxyUrl) return normalizedBackendUrl(explicitProxyUrl);

  return publicBackendUrl(publicApiUrl);
}

export function agentWebSocketUrl(publicApiUrl: string | null | undefined): string {
  try {
    const url = new URL(publicBackendUrl(publicApiUrl));
    if (url.protocol === "https:") url.protocol = "wss:";
    else if (url.protocol === "http:") url.protocol = "ws:";
    return `${url.toString().replace(/\/$/, "")}/agent`;
  } catch {
    return "wss://app.filestor.com/agent";
  }
}
