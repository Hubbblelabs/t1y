"use client";

import * as Sentry from "@sentry/nextjs";
import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { normalizeRoute } from "@/lib/observability/describe";

/**
 * Tells Sentry who is using the admin site and which page they are on, so a
 * browser error can be traced to a person (`user.email:…`) and the page they
 * were on, the same way API errors and app errors are. Also writes one info log
 * per page opened (`[/admin/participants] page opened`). Renders nothing.
 */
export function SentryUser({ id, email }: { id: string; email: string }) {
  const pathname = usePathname();

  useEffect(() => {
    Sentry.setUser({ id, email });
    return () => Sentry.setUser(null);
  }, [id, email]);

  useEffect(() => {
    const screen = normalizeRoute(pathname);
    Sentry.setTag("screen", screen);
    Sentry.logger.info(`[${screen}] page opened`, { screen, userId: id, userEmail: email });
  }, [pathname, id, email]);

  return null;
}
