// Operator configuration for the optional GitHub App (docs/design/board-github.md
// § G1 contract). All five variables or none: none leaves GitHub off; a partial
// or invalid set stops the backend at boot. Errors name variables, never values.
// The fifth is the private key, as a file (GITHUB_APP_PRIVATE_KEY_FILE) or as
// the PEM itself in a secret (GITHUB_APP_PRIVATE_KEY), never both.
import { createPrivateKey, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";

export interface GitHubAppConfig {
  appId: number;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: KeyObject;
  /** G3: the optional webhook secret; null leaves synchronization off. */
  webhookSecret: string | null;
}

/** G3's optional sixth variable (docs/design/board-github.md § G3 contract). */
export const GITHUB_APP_WEBHOOK_SECRET_ENV = "GITHUB_APP_WEBHOOK_SECRET";
const WEBHOOK_SECRET = /^[\x21-\x7e]{32,256}$/;

export const GITHUB_APP_ENV = [
  "GITHUB_APP_ID",
  "GITHUB_APP_SLUG",
  "GITHUB_APP_CLIENT_ID",
  "GITHUB_APP_CLIENT_SECRET",
  "GITHUB_APP_PRIVATE_KEY_FILE",
] as const;

/** The PEM itself, for hosts whose secrets are values rather than files
 *  (docs/design/board-github.md § G1, inline key amendment). It stands in for
 *  GITHUB_APP_PRIVATE_KEY_FILE; setting both is refused. */
export const GITHUB_APP_PRIVATE_KEY_ENV = "GITHUB_APP_PRIVATE_KEY";

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;
const CLIENT_ID = /^[A-Za-z0-9._-]{8,64}$/;

export function parseGitHubAppConfig(
  env: Record<string, string | undefined>,
  readFile: (path: string) => string = (path) => readFileSync(path, "utf8"),
): GitHubAppConfig | null {
  const inlineKey = env[GITHUB_APP_PRIVATE_KEY_ENV]?.trim() ?? "";
  const keyFile = env.GITHUB_APP_PRIVATE_KEY_FILE?.trim() ?? "";
  if (inlineKey && keyFile) throw new Error(`Set ${GITHUB_APP_PRIVATE_KEY_ENV} or GITHUB_APP_PRIVATE_KEY_FILE, not both`);
  // The inline key fills the key's place in the five.
  const values = GITHUB_APP_ENV.map((name) => name === "GITHUB_APP_PRIVATE_KEY_FILE" ? keyFile || inlineKey : env[name]?.trim() ?? "");
  const set = values.filter(Boolean).length;
  const webhookSecret = env[GITHUB_APP_WEBHOOK_SECRET_ENV]?.trim() ?? "";
  if (set === 0) {
    if (webhookSecret) throw new Error(`${GITHUB_APP_WEBHOOK_SECRET_ENV} is set without the GitHub App: set ${GITHUB_APP_ENV.join(", ")} too, or unset it`);
    return null;
  }
  if (webhookSecret && !WEBHOOK_SECRET.test(webhookSecret)) {
    throw new Error(`${GITHUB_APP_WEBHOOK_SECRET_ENV} must be 32 to 256 printable ASCII characters`);
  }
  if (set !== GITHUB_APP_ENV.length) {
    const missing = GITHUB_APP_ENV.filter((_, index) => !values[index])
      .map((name) => name === "GITHUB_APP_PRIVATE_KEY_FILE" ? `${name} (or ${GITHUB_APP_PRIVATE_KEY_ENV})` : name);
    throw new Error(`The GitHub App is partly configured: set all of ${GITHUB_APP_ENV.join(", ")} (or ${GITHUB_APP_PRIVATE_KEY_ENV} for the key) or none (missing ${missing.join(", ")})`);
  }
  const [idText, slug, clientId, clientSecret] = values as [string, string, string, string, string];
  if (!/^[1-9][0-9]{0,15}$/.test(idText)) throw new Error("GITHUB_APP_ID is not a positive integer");
  if (!SLUG.test(slug)) throw new Error("GITHUB_APP_SLUG is not a GitHub App slug");
  if (!CLIENT_ID.test(clientId)) throw new Error("GITHUB_APP_CLIENT_ID is not a GitHub App client ID");
  const keyName = keyFile ? "GITHUB_APP_PRIVATE_KEY_FILE" : GITHUB_APP_PRIVATE_KEY_ENV;
  let pem: string;
  if (keyFile) {
    try {
      pem = readFile(keyFile);
    } catch {
      throw new Error("GITHUB_APP_PRIVATE_KEY_FILE could not be read");
    }
  } else {
    // A secret store may keep the PEM on one line with literal "\n".
    pem = inlineKey.includes("\n") ? inlineKey : inlineKey.replace(/\\n/g, "\n");
  }
  let privateKey: KeyObject;
  try {
    privateKey = createPrivateKey(pem);
  } catch {
    throw new Error(`${keyName} does not hold a PEM private key`);
  }
  if (privateKey.asymmetricKeyType !== "rsa") throw new Error(`${keyName} must hold the app's RSA private key`);
  return { appId: Number(idText), slug, clientId, clientSecret, privateKey, webhookSecret: webhookSecret || null };
}
