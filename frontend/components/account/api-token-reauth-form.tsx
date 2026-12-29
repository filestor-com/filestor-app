"use client";
import { useState, type RefObject } from "react";
export interface ReauthFormModel {
  flow: { accepted: boolean; phase: string; review: { phase: string } | null };
  factorInput: RefObject<HTMLInputElement | null>;
  bindFactorInput: (input: HTMLInputElement | null) => void;
  verify: (kind: "password" | "google" | "totp" | "backup", value: string) => Promise<void>;
  methods: unknown | null; methodsError: boolean; loadMethods: () => Promise<void>;
  passwordAvailable: boolean; googleAccounts: readonly { id: string }[];
}
export function ApiTokenReauthForm({ model, purpose = "token" }: { model: ReauthFormModel; purpose?: "token" | "action" }) {
  const [backup, setBackup] = useState(false), [googleId, setGoogleId] = useState("");
  const review = model.flow.review;
  if (!model.flow.accepted || model.flow.phase !== "review") return null;
  const submit = (kind: "password" | "totp" | "backup") => { const input = model.factorInput.current; const value = input?.value ?? ""; if (input) input.value = ""; void model.verify(kind, value); };
  if (review?.phase === "mfa") return <form onSubmit={event => { event.preventDefault(); submit(backup ? "backup" : "totp"); }} className="grid gap-3" aria-label={purpose === "token" ? "Token second factor" : "Action second factor"}>
    <h2 className="font-semibold">Two-factor verification</h2><label>{backup ? "Backup code" : "Authenticator code"}<input key={backup ? "backup" : "totp"} ref={model.bindFactorInput} required aria-describedby="token-review-message" autoComplete="one-time-code" inputMode={backup ? "text" : "numeric"} className="block w-full border border-border p-2" /></label>
    <button type="submit">Verify code</button><button type="button" onClick={() => { if (model.factorInput.current) model.factorInput.current.value = ""; setBackup(value => !value); }}>{backup ? "Use authenticator code" : "Use a backup code"}</button>
  </form>;
  if (review?.phase !== "intent") return null;
  if (!model.methods) return <div><p role="status">{model.methodsError ? "Couldn't load verification methods." : "Loading verification methods…"}</p><button type="button" onClick={() => void model.loadMethods()}>Retry verification methods</button></div>;
  const password = model.passwordAvailable, google = model.googleAccounts;
  return <section className="grid gap-4" aria-label={purpose === "token" ? "Verify this token request" : "Verify this action request"}>
    {password && <form onSubmit={event => { event.preventDefault(); submit("password"); }} className="grid gap-2"><label>Your current account password<input type="password" ref={model.bindFactorInput} required aria-describedby="token-review-message" autoComplete="current-password" className="block w-full border border-border p-2" /></label><button type="submit">Verify password</button></form>}
    {!!google.length && <div className="grid gap-2">{google.length > 1 && <label>Linked Google account<select value={googleId} onChange={event => setGoogleId(event.target.value)}><option value="">Choose a linked account</option>{google.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}</select></label>}
      <button type="button" disabled={google.length > 1 && !google.some(row => row.id === googleId)} onClick={() => void model.verify("google", google.length === 1 ? google[0].id : googleId)}>Verify with Google</button><p className="text-sm">Google may reuse an existing sign-in. Filestor will check the linked identity and any required second factor.</p></div>}
    {!password && !google.length && <p>No supported verification method is available for this account.</p>}
  </section>;
}
