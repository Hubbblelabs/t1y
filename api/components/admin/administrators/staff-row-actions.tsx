"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, Loader2, PowerOff, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The deactivate/reactivate action the administrators list has always
 * described (see the page's own note about ending sessions immediately) but
 * never actually offered a button for.
 *
 * Deactivating calls DELETE — never a hard delete, see
 * lib/services/admins.ts's deactivateStaffMember — which also revokes every
 * session immediately. Reactivating is a plain status change back to ACTIVE.
 */
export function StaffRowActions({
  staffId,
  status,
  isSelf,
}: {
  staffId: string;
  status: string;
  /** The signed-in administrator cannot deactivate their own account. */
  isSelf: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [confirming, setConfirming] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = React.useState(false);
  const [tempPassword, setTempPassword] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  async function resetPassword() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/admins/${staffId}/reset-password`, {
        method: "POST",
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "Could not reset the password.");
        return;
      }
      setTempPassword(body.data.tempPassword);
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
      setConfirmingReset(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Refused by the browser; the password stays on screen to select by hand.
    }
  }

  async function deactivate() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/admins/${staffId}`, { method: "DELETE" });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "Could not deactivate this account.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  async function reactivate() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/admin/admins/${staffId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "ACTIVE" }),
      });
      const body = await response.json();
      if (!response.ok) {
        setError(body?.error?.message ?? "Could not reactivate this account.");
        return;
      }
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  if (isSelf) return <span className="text-ink-subtle text-xs">You</span>;

  if (error) {
    return (
      <div className="flex items-center justify-end gap-2">
        <span className="text-danger text-xs">{error}</span>
        <Button variant="ghost" size="sm" onClick={() => setError(null)}>
          OK
        </Button>
      </div>
    );
  }

  if (status !== "ACTIVE" && status !== "PENDING") {
    return (
      <Button variant="ghost" size="sm" onClick={reactivate} disabled={busy}>
        {busy ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        ) : (
          <RotateCcw className="size-3.5" aria-hidden="true" />
        )}
        Reactivate
      </Button>
    );
  }

  if (tempPassword) {
    return (
      <div className="flex flex-col items-end gap-1" role="status">
        <span className="text-ink-muted text-xs">Temporary password, shown once</span>
        <code className="bg-surface-sunken text-ink rounded px-2 py-1 font-mono text-sm select-all">
          {tempPassword}
        </code>
        <div className="flex gap-1">
          <Button variant="secondary" size="sm" onClick={() => copy(tempPassword)}>
            {copied ? (
              <Check className="size-3.5" aria-hidden="true" />
            ) : (
              <Copy className="size-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy"}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setTempPassword(null);
              setCopied(false);
              router.refresh();
            }}
          >
            Done
          </Button>
        </div>
      </div>
    );
  }

  if (confirmingReset) {
    return (
      <div className="flex flex-col items-end gap-1">
        <span className="text-ink-muted text-xs">Their current password will stop working.</span>
        <div className="flex gap-1">
          <Button variant="danger" size="sm" onClick={resetPassword} disabled={busy}>
            {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            Reset password
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setConfirmingReset(false)} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    );
  }

  if (confirming) {
    return (
      <div className="flex items-center gap-1">
        <Button variant="danger" size="sm" onClick={deactivate} disabled={busy}>
          {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : null}
          Confirm
        </Button>
        <Button variant="ghost" size="sm" onClick={() => setConfirming(false)} disabled={busy}>
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <div className="flex justify-end gap-1">
      <Button variant="ghost" size="sm" onClick={() => setConfirmingReset(true)}>
        <KeyRound className="size-3.5" aria-hidden="true" />
        Reset password
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(true)}>
        <PowerOff className="size-3.5" aria-hidden="true" />
        Deactivate
      </Button>
    </div>
  );
}
