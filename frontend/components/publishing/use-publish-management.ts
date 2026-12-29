import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/lib/api-error";
import type { PublishProfileResponse, PublishTemplate } from "@/lib/api";
import { useLivePublishedPages, usePublishActions } from "@/lib/hooks";
import { useAppSession } from "@/lib/auth-client";

const DEFAULT_TEMPLATE: PublishTemplate = {
  siteTitle: null,
  theme: "minimal",
  accent: null,
  font: "sans",
  colorScheme: "auto",
  showFooter: true,
};

/**
 * Whose publishing settings these are: the signed-in user (the handle,
 * template and custom domain are theirs) and the active workspace (the
 * published-pages list is per workspace). The manager is keyed by it, so a
 * change of identity starts from a fresh load and an earlier identity's
 * settings, drafts or late answers never show. A role-only change keeps it.
 */
export function usePublishingIdentity(): string {
  const { data } = useAppSession();
  const session = data as { user?: { id?: string }; session?: { activeOrganizationId?: string | null } } | null | undefined;
  return JSON.stringify([session?.user?.id ?? null, session?.session?.activeOrganizationId ?? null]);
}

export function usePublishManagement() {
  const publish = usePublishActions();
  const { data } = useAppSession();
  const session = data as { user?: { id?: string }; session?: { activeOrganizationId?: string | null } } | null | undefined;
  // The shared live-pages query (lib/hooks.ts): the list the Share & publish
  // dialog, sidebar and note properties read too. Every publish, unpublish
  // and handle/domain change keeps it in step, and a page leaves it as it
  // expires.
  const live = useLivePublishedPages();
  const [slug, setSlug] = useState<string | null>(null);
  const [slugInput, setSlugInput] = useState("");
  const [customDomain, setCustomDomain] = useState<string | null>(null);
  const [customDomainInput, setCustomDomainInput] = useState("");
  const [customDomainVerifiedAt, setCustomDomainVerifiedAt] = useState<string | null>(null);
  const [verificationRecord, setVerificationRecord] = useState<string | null>(null);
  const [verificationValue, setVerificationValue] = useState<string | null>(null);
  const [customDomainRoutable, setCustomDomainRoutable] = useState(false);
  const [customDomainCnameTarget, setCustomDomainCnameTarget] = useState<string | null>(null);
  const [customDomainRoutingStatus, setCustomDomainRoutingStatus] = useState<string | null>(null);
  const [customDomainSslStatus, setCustomDomainSslStatus] = useState<string | null>(null);
  const [customDomainRoutingError, setCustomDomainRoutingError] = useState<string | null>(null);
  const [template, setTemplate] = useState<PublishTemplate>(DEFAULT_TEMPLATE);
  const [siteTitleInput, setSiteTitleInput] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [domainBusy, setDomainBusy] = useState<"save" | "verify" | null>(null);
  /** Pages whose unpublish is in flight: a second request for one is a no-op. */
  const revokingRef = useRef(new Set<string>());
  const [revoking, setRevoking] = useState<ReadonlySet<string>>(() => new Set());
  /** The profile last shown, to tell an untouched field from a draft. */
  const applied = useRef<PublishProfileResponse | null>(null);

  /**
   * Show a profile. A save's own answer (`force`) replaces every field; a
   * refreshed read keeps a handle or domain the user is still editing.
   */
  const applyProfile = useCallback((profile: PublishProfileResponse, force = false) => {
    const previous = applied.current;
    applied.current = profile;
    const keep = (current: string, saved: string | null | undefined) => !force && previous !== null && current !== (saved ?? "");
    setSlug(profile.slug);
    setSlugInput((current) => (keep(current, previous?.slug) ? current : profile.slug ?? ""));
    setTemplate(profile.template);
    setSiteTitleInput((current) => (keep(current, previous?.template.siteTitle) ? current : profile.template.siteTitle ?? ""));
    setCustomDomain(profile.customDomain);
    setCustomDomainInput((current) => (keep(current, previous?.customDomain) ? current : profile.customDomain ?? ""));
    setCustomDomainVerifiedAt(profile.customDomainVerifiedAt);
    setVerificationRecord(profile.customDomainVerificationRecord);
    setVerificationValue(profile.customDomainVerificationValue);
    setCustomDomainRoutable(profile.customDomainRoutable);
    setCustomDomainCnameTarget(profile.customDomainCnameTarget);
    setCustomDomainRoutingStatus(profile.customDomainRoutingStatus);
    setCustomDomainSslStatus(profile.customDomainSslStatus);
    setCustomDomainRoutingError(profile.customDomainRoutingError);
  }, []);

  useEffect(() => {
    if (live.profile) applyProfile(live.profile);
  }, [live.profile, applyProfile]);

  // Signed in but in no workspace: publishing settings can't be read or
  // saved (every endpoint needs an active workspace), so none are shown.
  const noWorkspace = !!session?.user?.id && !session?.session?.activeOrganizationId;
  const loading = !noWorkspace && live.status === "loading" && !live.profile;
  const loadFailed = live.status === "error";
  /** The list is shown from an earlier read: its last refresh failed, so
   *  its URLs may be out of date (e.g. after a domain change). */
  const pagesStale = live.status === "ready" && live.error !== null;

  const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : "Something went wrong");
  // The save stands; only the page list behind it is out of date (its URLs
  // follow the handle and domain), and the list says so with Retry.
  const saved = (text: string, pagesRefreshed: boolean) =>
    pagesRefreshed ? text : `${text}, but your page links couldn't be refreshed`;

  const saveSlug = async () => {
    try {
      const { profile, pagesRefreshed } = await publish.setSlug(slugInput.trim());
      applyProfile(profile, true);
      setMsg(saved("Handle saved", pagesRefreshed));
    } catch (e) {
      setMsg(errMsg(e));
    }
  };

  const saveTemplate = async (next: PublishTemplate) => {
    setTemplate(next); // optimistic
    try {
      const { profile } = await publish.setTemplate(next);
      applyProfile(profile, true);
      setMsg("Template saved");
    } catch (e) {
      setMsg(errMsg(e));
    }
  };

  const patch = (p: Partial<PublishTemplate>) => void saveTemplate({ ...template, ...p });

  /** Leaving the Site title field saves it — only if it changed, so passing
   *  through never writes a stale title over one changed elsewhere. */
  const saveSiteTitle = () => {
    const next = siteTitleInput.trim() || null;
    if (next === (template.siteTitle ?? null)) return;
    patch({ siteTitle: next });
  };

  // Each profile save also refreshes the shared pages (their URLs follow the
  // handle and domain), so none of these re-reads the list itself.
  const saveCustomDomain = async (domain: string | null = customDomainInput.trim() || null) => {
    setDomainBusy("save");
    try {
      const { profile, pagesRefreshed } = await publish.setCustomDomain(domain);
      applyProfile(profile, true);
      setMsg(saved(profile.customDomain ? "Custom domain saved" : "Custom domain cleared", pagesRefreshed));
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setDomainBusy(null);
    }
  };

  const verifyCustomDomain = async () => {
    setDomainBusy("verify");
    try {
      const { profile, pagesRefreshed } = await publish.verifyCustomDomain();
      applyProfile(profile, true);
      setMsg(saved(profile.customDomainVerifiedAt ? "Custom domain verified" : "Verification pending", pagesRefreshed));
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setDomainBusy(null);
    }
  };

  const refreshCustomDomainRouting = async () => {
    setDomainBusy("verify");
    try {
      const { profile, pagesRefreshed } = await publish.refreshCustomDomainRouting();
      applyProfile(profile, true);
      setMsg(saved(profile.customDomainRoutable ? "Custom domain is active" : "Routing still pending", pagesRefreshed));
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      setDomainBusy(null);
    }
  };

  const revoke = async (id: string) => {
    if (revokingRef.current.has(id)) return;
    revokingRef.current.add(id);
    setRevoking(new Set(revokingRef.current));
    try {
      // Drops the page from the shared list at once, then refetches it.
      await publish.revoke(id);
    } catch (e) {
      setMsg(errMsg(e));
    } finally {
      revokingRef.current.delete(id);
      setRevoking(new Set(revokingRef.current));
    }
  };

  const livePages = live.pages;
  const domainStatus = !customDomain ? null : customDomainRoutable ? "active" : customDomainVerifiedAt ? "routing" : "verification";
  return {
    loading, slug, slugInput, setSlugInput, customDomain, customDomainVerifiedAt, customDomainInput,
    setCustomDomainInput, verificationRecord, verificationValue, customDomainCnameTarget,
    customDomainRoutingStatus, customDomainSslStatus, customDomainRoutingError, template,
    msg: msg ?? (loadFailed ? "Couldn't load your publishing settings. Refresh to try again." : null),
    siteTitleInput, setSiteTitleInput, saveSiteTitle,
    domainBusy, saveSlug, patch, saveCustomDomain, verifyCustomDomain, refreshCustomDomainRouting,
    revoke, revoking, livePages, domainStatus, noWorkspace, pagesStale, refreshPages: live.refetch,
    /** Commands wait for the workspace role, as the shared actions do. */
    canMutate: publish.ready,
  };
}
