import * as Sentry from "@sentry/nextjs";

import { baseSentryOptions } from "@/lib/observability/sentry-options";

/**
 * Node.js runtime: route handlers, server components, cron jobs.
 *
 * The app's structured logger (`lib/utils/logger.ts`) sends its records to
 * Sentry Logs itself, so the console integration is not used — it would
 * record every line twice.
 */
Sentry.init(baseSentryOptions());
