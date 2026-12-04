import * as Sentry from "@sentry/nextjs";

import { baseSentryOptions } from "@/lib/observability/sentry-options";

/**
 * Browser (admin website). Captures uncaught errors and unhandled promise
 * rejections automatically.
 *
 * Session Replay records only when an error happens (never for ordinary
 * sessions) and masks all text, inputs and media: the admin pages show
 * participant details.
 */
Sentry.init({
  ...baseSentryOptions(),
  integrations: [
    Sentry.replayIntegration({
      maskAllText: true,
      maskAllInputs: true,
      blockAllMedia: true,
    }),
  ],
  replaysSessionSampleRate: 0,
  replaysOnErrorSampleRate: 1.0,
});

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
