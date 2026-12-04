import * as Sentry from "@sentry/nextjs";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

/**
 * Reports errors Next.js catches itself: server components, route handlers
 * that throw outside `defineRoute`, the proxy, and server actions.
 */
export const onRequestError = Sentry.captureRequestError;
