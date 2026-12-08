import { and, eq, gte, sql } from "drizzle-orm";

import { db, sandboxes, vmUsage } from "@/db";
import { planFor } from "@/lib/billing";

/**
 * VM time per month, against the plan's allowance (lib/pricing.ts). A month is a calendar
 * month in UTC; a stretch counts in the month it ended, and a VM running right now counts
 * up to this moment.
 *
 * The allowance is the user's own plan's (`planFor`). It used to be a hard-coded "free"
 * for everybody.
 */

/** The user's plan allowance in seconds. */
export async function vmAllowanceSeconds(userId: number) {
  return (await planFor(userId)).allowances.vmMinutesPerMonth * 60;
}

export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** When the allowance starts again. */
export function nextMonthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

/** Records one finished stretch. Called wherever a VM stops running (lib/sandbox). */
export async function recordVmStretch(input: {
  userId: number;
  agentId: string;
  startedAt: Date;
  endedAt: Date;
  seconds: number;
}) {
  if (input.seconds <= 0) return;
  await db.insert(vmUsage).values(input);
}

/** Seconds of VM time this user has used this month, including VMs running now. */
export async function vmSecondsThisMonth(userId: number, now = new Date()) {
  const [done] = await db
    .select({ total: sql<number>`coalesce(sum(${vmUsage.seconds}), 0)::int` })
    .from(vmUsage)
    .where(and(eq(vmUsage.userId, userId), gte(vmUsage.endedAt, monthStart(now))));

  // Stretches still going: from when they began (or the month began) to now.
  const [live] = await db
    .select({
      total: sql<number>`coalesce(sum(extract(epoch from (${now.toISOString()}::timestamptz - greatest(${sandboxes.runningSince}, ${monthStart(now).toISOString()}::timestamptz)))), 0)::int`,
    })
    .from(sandboxes)
    .where(and(eq(sandboxes.userId, userId), eq(sandboxes.status, "running")));

  return (done?.total ?? 0) + Math.max(0, live?.total ?? 0);
}

export type VmBudget = { usedSeconds: number; allowanceSeconds: number; leftSeconds: number; resetsAt: Date };

export async function vmBudget(userId: number): Promise<VmBudget> {
  const [allowanceSeconds, usedSeconds] = await Promise.all([
    vmAllowanceSeconds(userId),
    vmSecondsThisMonth(userId),
  ]);
  return {
    usedSeconds,
    allowanceSeconds,
    leftSeconds: Math.max(0, allowanceSeconds - usedSeconds),
    resetsAt: nextMonthStart(),
  };
}

/** What to tell someone whose VM time is used up. */
export function vmCapMessage(budget: VmBudget) {
  const minutes = Math.round(budget.allowanceSeconds / 60);
  const when = budget.resetsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  return `You've used your ${minutes} minutes of VM time this month. It resets on ${when}; upgrade your plan for more.`;
}
