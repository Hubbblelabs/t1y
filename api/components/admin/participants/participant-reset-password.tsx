"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Check, Copy, KeyRound, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

/**
 * "Reset password" for a family that forgot theirs and asked through the app
 * (the request shows up in the Support inbox as "Password reset requested").
 *
 * Issues a one-time temporary password for the whole household. It is shown
 * here once; the coordinator passes it to the family, who must choose their own
 * password at the next sign-in.
 */
export function ParticipantResetPassword({ participantId }: { participantId: string }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [result, setResult] = React.useState<{ tempPassword: string; accounts: number } | null>(
    null,
  );

  async function handleReset() {
    if (
      !window.confirm(
        "Issue a new temporary password? The family's current password stops working and they are signed out everywhere.",
      )
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/participants/${participantId}/reset-password`, {
        method: "POST",
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "Could not reset the password.");
        return;
      }
      setResult({ tempPassword: body.data.tempPassword, accounts: body.data.accountsUpdated });
    } catch {
      setError("Could not reset the password. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (result) {
    return (
      <Card className="border-warning/40 bg-warning-soft/40 p-4">
        <div className="flex items-start gap-2">
          <Check className="text-success mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="flex-1">
            <p className="text-ink text-xs font-medium">
              Password reset{result.accounts > 1 ? ` for ${result.accounts} accounts in this family` : ""}.
            </p>
            <p className="text-ink-muted mt-1 text-xs">
              Temporary password — shown once. Give it to the family now; they will be asked to
              choose their own when they sign in.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <code className="bg-surface text-ink rounded px-2 py-1 font-mono text-sm">
                {result.tempPassword}
              </code>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => copy(result.tempPassword)}
              >
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              className="mt-3"
              onClick={() => {
                setResult(null);
                router.refresh();
              }}
            >
              Done
            </Button>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <Card className="p-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-ink text-xs font-medium">Forgot password?</p>
          <p className="text-ink-muted mt-0.5 text-xs">
            Issue a temporary password for this family.
          </p>
        </div>
        <Button type="button" variant="secondary" size="sm" onClick={handleReset} disabled={busy}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <KeyRound className="size-3.5" />}
          Reset password
        </Button>
      </div>
      {error ? (
        <p className="text-danger mt-2 flex items-center gap-1 text-xs" role="alert">
          <AlertCircle className="size-3.5" aria-hidden="true" />
          {error}
        </p>
      ) : null}
    </Card>
  );
}
