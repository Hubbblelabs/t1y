import type { Metadata } from "next";
import Link from "next/link";

import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Forgot your password" };

/**
 * No email is set up to send reset links, so another administrator issues a
 * temporary password from the staff list.
 */
export default function ForgotPasswordPage() {
  return (
    <>
      <div className="text-center">
        <h1 className="text-ink text-2xl font-semibold tracking-tight">
          Ask another administrator
        </h1>
        <p className="text-ink-muted mt-2 text-xs">
          They can give you a temporary password. No email is sent.
        </p>
      </div>
      <ol className="text-ink mt-8 list-decimal space-y-3 pl-5 text-xs">
        <li>
          They open <strong>Who can sign in</strong> and find your name.
        </li>
        <li>
          They choose <strong>Reset password</strong> and give you the temporary password.
        </li>
        <li>You sign in with it, then choose your own.</li>
      </ol>
      <Button variant="secondary" size="lg" asChild className="mt-7 h-11 w-full">
        <Link href="/admin/login">Back to sign in</Link>
      </Button>
    </>
  );
}
