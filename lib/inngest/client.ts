import * as Sentry from "@sentry/nextjs";
import { EventSchemas, Inngest, InngestMiddleware } from "inngest";

/**
 * Every event Omnix sends, declared once so both ends are typed.
 *
 * - `agent/task.run` — a task is due (from the minute scheduler) or the user pressed
 *   "Run now". `dueAt` is the scheduled time it is standing in for, and is also what
 *   makes the event's own id unique per due time, so a cron that fires twice runs once.
 * - `approval/decided` — the user answered an approval card. A background run is parked
 *   on `step.waitForEvent` for exactly this, which is what lets it carry on afterwards
 *   instead of just ending (decision D41).
 */
type OmnixEvents = {
  "agent/task.run": {
    data: { taskId: string; trigger: "schedule" | "manual"; dueAt?: string };
  };
  "approval/decided": {
    data: { approvalId: string; decision: "approved" | "rejected" };
  };
};

/**
 * Reports a background function's error to Sentry (lib/sentry.ts). Inngest catches what
 * a function throws, so Next's request hook never sees it. Each failed attempt is reported,
 * retries included, tagged with the function and run; a no-op without a DSN.
 */
const sentryMiddleware = new InngestMiddleware({
  name: "Sentry",
  init: () => ({
    onFunctionRun: ({ fn, ctx }) => ({
      transformOutput: async ({ result }) => {
        if (!result.error) return;
        Sentry.captureException(result.error, {
          tags: { inngestFunction: fn.id(), inngestRunId: ctx.runId },
        });
        // A serverless function may be frozen as soon as it answers Inngest.
        await Sentry.flush(2000);
      },
    }),
  }),
});

export const inngest = new Inngest({
  id: "omnix",
  schemas: new EventSchemas().fromRecord<OmnixEvents>(),
  eventKey: process.env.INNGEST_EVENT_KEY,
  middleware: [sentryMiddleware],
});

/** The event id for a scheduled run, so the same due time can only be queued once. */
export function taskRunEventId(taskId: string, dueAt: Date) {
  return `task-${taskId}-${dueAt.toISOString()}`;
}
