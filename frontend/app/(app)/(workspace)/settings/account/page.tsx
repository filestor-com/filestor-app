"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { HOME_PATH } from "@/lib/landing";
import { KeyRound, Lock, Mail, ShieldCheck, User } from "lucide-react";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useAccountSecurity } from "@/components/account/use-account-security";
import { formatDate } from "@/lib/format";
import { MfaDialog } from "@/components/account/mfa-dialog";
import { ActionApprovalsCard } from "@/components/account/action-approvals-card";
import { useActionApprovals } from "@/components/account/use-action-approvals";
import { ApiTokensCard } from "@/components/account/api-tokens-card";
import { ThemeCard } from "@/components/account/theme-card";
import { PageHeader } from "@/components/shell/page-header";
import { PublicLinksCard } from "@/components/account/public-links-card";

export default function AccountPage() {
  const router = useRouter();
  const { data: session, isPending, refetch } = useAppSession();
  const [mfaDialog, setMfaDialog] = useState<null | "enable" | "disable" | "regenerate">(null);
  const security = useAccountSecurity(session?.user?.id ?? null, session?.session?.id ?? null);
  const { hasCredentialAccount } = security;
  const approvals = useActionApprovals();
  const accountKey = session?.user?.id;
  // The sections above the API tokens card have rendered their final layout:
  // the credential check (password section) and the approvals list both
  // answered, successfully or not. A `#api-tokens` arrival keeps the card in
  // view until then.
  const sectionsAboveTokensSettled = hasCredentialAccount !== null && !approvals.loading;

  // The dev auth bypass has no Better Auth session for this page. Signed-out
  // visitors never get here: the workspace shell sends them to login first
  // (docs/design/ui-refresh.md Appendix A, Session).
  useEffect(() => {
    if (!AUTH_ENABLED) router.replace(HOME_PATH);
  }, [router]);

  if (isPending || !session?.user) {
    return (
      <div className="flex min-h-48 items-center justify-center">
        <div className="text-text-secondary">Loading account...</div>
      </div>
    );
  }

  const user = session.user as {
    id: string;
    name?: string | null;
    email?: string | null;
    username?: string | null;
    role?: string | null;
    createdAt?: string | Date | null;
    twoFactorEnabled?: boolean | null;
  };
  const mfaEnabled = !!user.twoFactorEnabled;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Account" meta="Your Filestor account." />

      <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
        <div className="border-b border-border-subtle px-6 py-4">
          <h2 className="text-base font-semibold">Profile</h2>
        </div>
        <dl className="divide-y divide-border-subtle">
          <Row icon={<User size={14} />} label="Name" value={user.name ?? "—"} />
          <Row icon={<Mail size={14} />} label="Email" value={user.email ?? "—"} />
          <Row
            icon={<ShieldCheck size={14} />}
            label="Role"
            value={
              <span className="rounded-full bg-bg-hover px-2.5 py-1 text-xs font-medium capitalize text-text-secondary">
                {user.role ?? "user"}
              </span>
            }
          />
          <Row label="Member since" value={formatDate(user.createdAt)} />
        </dl>
      </section>

      <ThemeCard />

      <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-6 py-4">
          <div className="flex items-center gap-2">
            <KeyRound size={14} className="text-text-secondary" />
            <h2 className="text-base font-semibold">Two-factor authentication</h2>
          </div>
          <span
            className={`rounded-full px-2.5 py-1 text-xs font-medium ${
              mfaEnabled ? "bg-green-50 text-green-700" : "bg-bg-hover text-text-secondary"
            }`}
          >
            {mfaEnabled ? "Enabled" : "Disabled"}
          </span>
        </div>
        <div className="grid gap-3 px-6 py-4 text-sm text-text-secondary">
          <p>
            Adds a 6-digit code from your authenticator app on top of your password.
            Strongly recommended for accounts with admin or owner roles.
          </p>
          <div className="flex flex-wrap gap-2">
            {!mfaEnabled ? (
              <button
                type="button"
                onClick={() => setMfaDialog("enable")}
                className="rounded-[var(--radius-button)] bg-accent px-3 py-1.5 text-sm font-medium text-text-on-accent hover:bg-accent-hover"
              >
                Enable two-factor
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setMfaDialog("regenerate")}
                  className="rounded-[var(--radius-button)] border border-border-subtle bg-bg-primary px-3 py-1.5 text-sm font-medium text-text-primary hover:bg-bg-hover"
                >
                  Regenerate backup codes
                </button>
                <button
                  type="button"
                  onClick={() => setMfaDialog("disable")}
                  className="rounded-[var(--radius-button)] border border-red-500/40 px-3 py-1.5 text-sm font-medium text-danger hover:bg-red-500/5"
                >
                  Disable
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {mfaDialog && (
        <MfaDialog
          key={accountKey}
          open={true}
          mode={mfaDialog}
          onClose={() => setMfaDialog(null)}
          onCompleted={() => { void refetch?.(); }}
          hasCredentialAccount={hasCredentialAccount}
        />
      )}

      {hasCredentialAccount && <ChangePasswordSection key={accountKey} security={security} />}

      {AUTH_ENABLED && <ActionApprovalsCard model={approvals} />}

      {AUTH_ENABLED && <ApiTokensCard owner={{ userId: user.id, sessionId: session.session?.id ?? null, activeOrganizationId: session.session?.activeOrganizationId ?? null }} arrivalSettled={sectionsAboveTokensSettled} />}

      {hasCredentialAccount === false && (
        <section className="rounded-[var(--radius-panel)] border border-dashed border-border bg-bg-secondary/50 px-6 py-5 text-sm text-text-secondary">
          You signed in with a connected provider (Google), so password changes are handled on that provider's account
          page. Manage your sign-in there.
        </section>
      )}

      {/* Below the API tokens card, so a `#api-tokens` arrival never moves
          when this list loads. Keyed by identity: another user or workspace
          starts with a fresh list and no carried-over notices. */}
      {AUTH_ENABLED && <PublicLinksCard key={`${user.id}:${session.session?.activeOrganizationId ?? ""}`} />}
    </div>
  );
}

function Row({ icon, label, value }: { icon?: React.ReactNode; label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 px-6 py-3">
      <dt className="flex items-center gap-2 text-sm text-text-secondary">
        {icon}
        {label}
      </dt>
      <dd className="text-sm text-text-primary">{value}</dd>
    </div>
  );
}

function ChangePasswordSection({ security }: { security: ReturnType<typeof useAccountSecurity> }) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const { submitting, error, success, changePassword } = security;
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(true);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const changed = await changePassword({ currentPassword, newPassword, confirmPassword, revokeOtherSessions });
    if (!changed) return;
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
  };

  return (
    <section className="rounded-[var(--radius-panel)] border border-border-subtle bg-bg-secondary shadow-[0_1px_2px_0_var(--color-shadow)]">
      <div className="flex items-center gap-2 border-b border-border-subtle px-6 py-4">
        <Lock size={14} className="text-text-secondary" />
        <h2 className="text-base font-semibold">Change password</h2>
      </div>
      <form onSubmit={handleSubmit} className="grid gap-4 px-6 py-5">
        {error && (
          <p className="rounded-[var(--radius-input)] border border-red-500/40 bg-red-500/5 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}
        {success && (
          <p className="rounded-[var(--radius-input)] border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
            Password updated.
          </p>
        )}
        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Current password</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className="w-full max-w-md rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            autoComplete="current-password"
            required
          />
        </label>
        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">New password</span>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full max-w-md rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        <label className="block text-sm text-text-secondary">
          <span className="mb-1 block">Confirm new password</span>
          <input
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full max-w-md rounded-[var(--radius-input)] border border-border bg-bg-primary px-3 py-2 text-sm text-text-primary outline-none focus:border-accent"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-text-secondary">
          <input
            type="checkbox"
            checked={revokeOtherSessions}
            onChange={(e) => setRevokeOtherSessions(e.target.checked)}
            className="h-4 w-4 rounded border-border accent-accent"
          />
          Sign out of other devices
        </label>
        <div>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-[var(--radius-button)] bg-accent px-4 py-2 text-sm font-medium text-text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-60"
          >
            {submitting ? "Updating…" : "Update password"}
          </button>
        </div>
      </form>
    </section>
  );
}
