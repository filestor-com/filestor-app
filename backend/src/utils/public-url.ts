/** Public links use the web-app origin even when the API has a separate host. */
export function publicAppBaseUrl(): string {
  return process.env.APP_URL ?? "http://localhost:30000";
}
