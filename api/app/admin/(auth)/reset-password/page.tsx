import type { Metadata } from "next";
import { Suspense } from "react";

import { ResetPasswordForm } from "@/components/admin/password-forms";
import { Skeleton } from "@/components/ui/states";

export const metadata: Metadata = { title: "Choose a new password" };

export default function ResetPasswordPage() {
  return (
    <>
      <div className="mb-8 text-center">
        <h1 className="text-ink text-2xl font-semibold tracking-tight">Choose a new password</h1>
        <p className="text-ink-muted mt-2 text-xs">
          Pick a password you do not use anywhere else.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-56 w-full" />}>
        <ResetPasswordForm />
      </Suspense>
    </>
  );
}
