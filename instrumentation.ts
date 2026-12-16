import * as Sentry from "@sentry/nextjs";

import { sentryOptions } from "@/lib/sentry";

/**
 * Runs once per server instance (Node and edge alike) before any request: starts error
 * tracking when NEXT_PUBLIC_SENTRY_DSN is set (lib/sentry.ts). `@sentry/nextjs` resolves to
 * the right build for each runtime.
 */
export function register() {
  if (!sentryOptions().enabled) return;
  Sentry.init(sentryOptions());
}

/** Every error a page, route handler, server action or the proxy throws. */
export const onRequestError = Sentry.captureRequestError;
