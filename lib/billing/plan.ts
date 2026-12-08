import { cache } from "react";
import { eq } from "drizzle-orm";

import { db, subscriptions, type Subscription } from "@/db";
import { getPlan, isPlanId, type PlanId, type PricingPlan } from "@/lib/pricing";

/**
 * Which plan a user is on, and therefore what they are allowed.
 *
 * The one place a user's plan is decided. Everything that enforces an allowance reads it
 * here — tokens (lib/token-budget.ts), VM time (lib/vm-usage.ts), agents
 * (`createAgent`) — and so do the screens that show the same numbers, so what a meter
 * says and what a limit does can't drift apart.
 *
 * Before this, both limits imported a hard-coded `MOCK_CURRENT_PLAN_ID` from
 * lib/mock-data.ts, which meant every user was permanently on Free with no way to be
 * given more. The enforcement was real; only the plan behind it wasn't.
 *
 * Payments are still Phase 7 (docs/08-roadmap.md): a row in `subscriptions` is written by
 * hand for now. Nothing here talks to a payment provider.
 */

/** The row `planIdFor` needs. Narrow so a caller can pass a partial select. */
type PlanRow = Pick<Subscription, "planId" | "status" | "currentPeriodEnd">;

/**
 * What a subscription row means, without the database, so the rules can be checked
 * directly (the same shape as `judgeTokenBudget`).
 *
 * No row is Free, and so is anything we can't honour:
 * - **canceled** keeps the plan until the period that was paid for runs out, then Free.
 * - **past_due** drops to Free allowances. Nothing is deleted and no agent is touched —
 *   the larger limits simply stop applying until the payment goes through.
 * - a `plan_id` naming a plan we no longer have reads as Free, loudly.
 */
export function planIdFor(row: PlanRow | undefined, now = new Date()): PlanId {
  if (!row) return "free";

  if (!isPlanId(row.planId)) {
    console.warn(`subscriptions.plan_id "${row.planId}" isn't a plan Omnix has; treating it as free.`);
    return "free";
  }

  if (row.status === "canceled") {
    return row.currentPeriodEnd && row.currentPeriodEnd > now ? row.planId : "free";
  }
  if (row.status === "past_due") return "free";

  return row.planId;
}

/**
 * The user's plan, with its allowances and features.
 *
 * Wrapped in React's `cache()` like `getCurrentUser`, so one page render that both draws
 * the sidebar's token meter and checks a limit pays for a single read. Outside a render
 * (a route handler, an Inngest step) `cache` simply calls through.
 */
export const planFor = cache(async function planFor(userId: number): Promise<PricingPlan> {
  const [row] = await db
    .select({
      planId: subscriptions.planId,
      status: subscriptions.status,
      currentPeriodEnd: subscriptions.currentPeriodEnd,
    })
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);

  return getPlan(planIdFor(row));
});
