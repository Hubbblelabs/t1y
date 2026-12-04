import * as Sentry from "@sentry/nextjs";

import { baseSentryOptions } from "@/lib/observability/sentry-options";

/** Edge runtime (the Next.js `proxy` and any edge routes). */
Sentry.init(baseSentryOptions());
