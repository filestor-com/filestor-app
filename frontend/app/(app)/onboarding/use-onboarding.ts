"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AUTH_ENABLED, useAppSession } from "@/lib/auth-client";
import { useOrgActions, useRootActions } from "@/lib/hooks";
import { HOME_PATH } from "@/lib/landing";
import { SIGNUP_PLAN_STORAGE_KEY } from "@/lib/plan";

export function useOnboarding() {
  const orgActions = useOrgActions();
  const rootActions = useRootActions();
  const router = useRouter();
  const { data: session, isPending } = useAppSession();
  const [name, setName] = useState("My R2 bucket");
  const [bucket, setBucket] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [prefix, setPrefix] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [checking, setChecking] = useState(true);

  // Not signed in → kick to /signup; already has a root → straight to Home.
  useEffect(() => {
    if (!AUTH_ENABLED) {
      router.replace(HOME_PATH);
      return;
    }
    if (isPending) return;
    if (!session?.user?.id) {
      router.replace("/signup");
      return;
    }

    let cancelled = false;
    // Apply the plan picked on /signup once the auto-provisioned org exists.
    // Fire-and-forget: the user's onboarding shouldn't block on this, and
    // the server defaults missing plans to "team" anyway.
    try {
      const stored = localStorage.getItem(SIGNUP_PLAN_STORAGE_KEY);
      if (stored === "individual" || stored === "team") {
        void orgActions.setPlan(stored).finally(() => {
          try { localStorage.removeItem(SIGNUP_PLAN_STORAGE_KEY); } catch { /* noop */ }
        });
      }
    } catch { /* localStorage unavailable — skip */ }

    rootActions
      .list()
      .then((roots) => {
        if (cancelled) return;
        if (roots && roots.length > 0) {
          router.replace(HOME_PATH);
          return;
        }
        setChecking(false);
      })
      .catch(() => {
        if (cancelled) return;
        setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [session, isPending, router]);

  async function handleSubmit() {
    setError("");
    if (!bucket.trim() || !endpoint.trim() || !accessKeyId.trim() || !secretAccessKey) {
      setError("Bucket, endpoint, access key id, and secret access key are all required.");
      return;
    }

    setSubmitting(true);
    try {
      await rootActions.create({
        name: name.trim() || "My R2 bucket",
        provider: "r2",
        bucket: bucket.trim(),
        endpoint: endpoint.trim(),
        accessKeyId: accessKeyId.trim(),
        secretAccessKey,
        prefix: prefix.trim() || undefined,
      });
      router.replace(HOME_PATH);
    } catch (err) {
      setSubmitting(false);
      setError((err as Error).message || "Failed to connect bucket");
    }
  }

  function handleSkip() {
    router.replace(HOME_PATH);
  }

  return { name, setName, bucket, setBucket, endpoint, setEndpoint, accessKeyId, setAccessKeyId, secretAccessKey, setSecretAccessKey, prefix, setPrefix, error, submitting, checking, isPending, handleSubmit, handleSkip };
}
