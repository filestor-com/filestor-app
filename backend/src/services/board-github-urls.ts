// Server-built return URLs for the GitHub connect flow
// (docs/design/board-github.md § G1 contract). `returnTo` is a closed set;
// no URL or path ever comes from the request. The app's base URL is
// supplied by the composition root.
import type { GitHubConnectReturn } from "@filestor/shared/board-github";
import type { GitHubConnectUrls } from "./board-github-connect.service";

const RETURN_PATHS: Record<GitHubConnectReturn, string> = {
  settings: "/settings/integrations",
};

export function githubConnectUrls(appBaseUrl: () => string): GitHubConnectUrls {
  return {
    returnUrl(returnTo, flowId) {
      const url = new URL(RETURN_PATHS[returnTo], appBaseUrl());
      if (flowId) url.searchParams.set("githubFlow", flowId);
      return url.toString();
    },
  };
}
