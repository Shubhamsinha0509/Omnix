/**
 * Error tracking with Sentry (free Developer plan). Off unless NEXT_PUBLIC_SENTRY_DSN is
 * set: with no DSN nothing is initialised and every Sentry call is a no-op.
 *
 * What is sent: errors and their stack traces, the route, and the environment. Not sent:
 * cookies, headers that identify the user, request bodies, IP addresses
 * (`sendDefaultPii: false`), and no performance traces or session replays, so chats,
 * emails and tool results stay out of it unless an error message quotes them.
 *
 * Where errors come from: `instrumentation.ts` (server and edge, plus every failed request
 * through `onRequestError`), `instrumentation-client.ts` (the browser), `app/global-error.tsx`
 * (a page that crashed), and the Inngest client's middleware (background tasks, which
 * Next's request hook never sees).
 */
export const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || undefined;

/** The options every runtime shares. */
export function sentryOptions() {
  return {
    dsn: SENTRY_DSN,
    enabled: Boolean(SENTRY_DSN),
    // Vercel says production / preview / development; elsewhere, NODE_ENV.
    environment: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV || process.env.NODE_ENV,
    sendDefaultPii: false,
    // Errors only: the free plan's quota goes on what breaks, not on timings.
    tracesSampleRate: 0,
  };
}
