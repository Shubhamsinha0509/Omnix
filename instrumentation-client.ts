import * as Sentry from "@sentry/nextjs";

import { sentryOptions } from "@/lib/sentry";

// Browser errors, when NEXT_PUBLIC_SENTRY_DSN is set (lib/sentry.ts). No replays, no traces.
if (sentryOptions().enabled) Sentry.init(sentryOptions());

/** Tags errors with the page the user was moving to. */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
