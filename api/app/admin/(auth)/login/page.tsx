import type { Metadata } from "next";
import { Suspense } from "react";

import { LoginForm } from "@/components/admin/login-form";
import { Skeleton } from "@/components/ui/states";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <>
      <div className="mb-8 text-center">
        <h1 className="text-ink text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-ink-muted mt-2 text-xs">
          Use your administrator account.
        </p>
      </div>

      {/* The form reads `?next=` from the URL, which requires a Suspense
          boundary around the client component that calls useSearchParams. */}
      <Suspense fallback={<Skeleton className="h-72 w-full" />}>
        <LoginForm />
      </Suspense>
    </>
  );
}
