"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { resetPassword } from "@/lib/auth/client";
import { PASSWORD_RULE_MESSAGE, passwordProblem } from "@/lib/auth/password-rule";

/** Sets a new password from an emailed token. */
export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [password, setPassword] = React.useState("");
  const [confirmation, setConfirmation] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  if (!token) {
    return (
      <div
        role="alert"
        className="bg-danger-soft text-danger flex items-start gap-2 rounded-md p-3 text-xs"
      >
        <AlertCircle className="mt-px size-4 shrink-0" aria-hidden="true" />
        <span>
          This reset link is invalid or has expired.{" "}
          <Link href="/admin/forgot-password" className="underline">
            Ask another administrator
          </Link>{" "}
          for a temporary password.
        </span>
      </div>
    );
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirmation) {
      setError("The two passwords do not match.");
      return;
    }

    setPending(true);
    try {
      const result = await resetPassword({ newPassword: password, token: token! });
      if (result.error) {
        setError("This reset link is invalid or has expired. Request a new one.");
        return;
      }
      router.push("/admin/login?reset=1");
    } catch {
      setError("Unable to reset your password right now. Please try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {error ? (
        <div
          role="alert"
          className="bg-danger-soft text-danger flex items-start gap-2 rounded-md p-3 text-xs"
        >
          <AlertCircle className="mt-px size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <Field
        label="New password"
        htmlFor="password"
        hint={PASSWORD_RULE_MESSAGE}
        required
      >
        <PasswordInput
          className="h-11"
          name="password"
          autoComplete="new-password"
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          disabled={pending}
        />
      </Field>

      <Field label="Confirm new password" htmlFor="confirmation" required>
        <PasswordInput
          className="h-11"
          name="confirmation"
          autoComplete="new-password"
          required
          value={confirmation}
          onChange={(event) => setConfirmation(event.target.value)}
          disabled={pending}
        />
      </Field>

      <Button type="submit" variant="primary" size="lg" className="h-11 w-full" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Saving…
          </>
        ) : (
          "Set new password"
        )}
      </Button>
    </form>
  );
}
