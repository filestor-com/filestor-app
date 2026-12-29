// GitHub integration route composer (docs/design/board-github.md § G1
// contract). Each slice owns its handlers:
//   board-github-connect.routes.ts   — connect flow start, status, callback
//   board-github-accounts.routes.ts  — account list, detail, Check now,
//                                       repositories, disconnect
import { Elysia } from "elysia";
import type { Auth } from "../auth";
import type { AuthPluginDeps } from "../middleware/auth-macro";
import type { AuditService } from "../services/audit.service";
import type { BoardGitHubAccountService } from "../services/board-github-account.service";
import type { BoardGitHubConnectService } from "../services/board-github-connect.service";
import { createBoardGitHubAccountRoutes } from "./board-github-accounts.routes";
import { createBoardGitHubConnectRoutes } from "./board-github-connect.routes";

export interface BoardGitHubRouteDeps {
  connect: BoardGitHubConnectService;
  accounts: BoardGitHubAccountService;
  audit: AuditService;
  authDeps: AuthPluginDeps;
  /** APP_URL's origin when the auth host differs: GitHub's backend-host
   *  callback is relayed there (FIX-85). */
  callbackRelayOrigin?: string | null;
}

export function createBoardGitHubRoutes(auth: Auth, deps: BoardGitHubRouteDeps) {
  return new Elysia()
    .use(createBoardGitHubConnectRoutes(auth, deps.connect, deps.audit, deps.authDeps, deps.callbackRelayOrigin ?? null))
    .use(createBoardGitHubAccountRoutes(auth, deps.accounts, deps.audit, deps.authDeps));
}
