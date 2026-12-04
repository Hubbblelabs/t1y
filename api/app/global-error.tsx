"use client";

import * as Sentry from "@sentry/nextjs";
import NextError from "next/error";
import { useEffect } from "react";

/**
 * Last-resort boundary: renders when the root layout itself fails.
 *
 * Errors thrown on the server arrive here with a `digest` and were already
 * reported by `onRequestError`; only digest-less (browser) errors are captured
 * here, so nothing is reported twice.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    if (!error.digest) Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="en">
      <body>
        {/* The App Router exposes no status code for errors; 0 renders the
            generic message. */}
        <NextError statusCode={0} />
      </body>
    </html>
  );
}
