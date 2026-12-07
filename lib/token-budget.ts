import { and, asc, eq, gte, sql } from "drizzle-orm";

import { db, runs, type User } from "@/db";
import { MOCK_CURRENT_PLAN_ID } from "@/lib/mock-data";
import { getPlan } from "@/lib/pricing";
import { monthBounds } from "@/lib/usage";

/**
 * AI tokens per user (D68), checked before a run starts: a chat message, a scheduled run,
 * a "Run now".
 *
 * Two limits, from the run log (input + output tokens per run, as the Usage page counts them):
 *
 * - **Month:** the plan's `tokensPerMonth` (lib/pricing.ts). The plan is still mock.
 * - **Day:** a rolling 24 hours, `AI_DAILY_TOKENS_PER_USER` (default 30,000; 0 turns it
 *   off). Groq's free tier gives the whole site 200,000 tokens a day, so without this one
 *   person could use everyone's day.
 *
 * A run's tokens are written when it finishes, so this check alone can only refuse the
 * *next* run — which would let one background run of 25 turns spend a whole month's
 * allowance before anything noticed. So the allowance left over (`remaining`) goes to the
 * runner as the run's own ceiling, and the run stops when it crosses it. A run can still
 * overshoot by the turn that crossed the line, which is unavoidable: a turn's cost isn't
 * known until it has been made.
 *
 * Approvals resuming a run aren't re-checked: that work was already started and agreed to.
 * The resumed turn keeps the ceiling the paused one had, carried in the approval row.
 *
 * `AI_UNLIMITED_USERS` (comma-separated emails) skips both: the owner testing the site.
 */

export const DEFAULT_DAILY_TOKENS = 30_000;
const DAY_MS = 24 * 60 * 60_000;

export function dailyTokenLimit(env: Record<string, string | undefined> = process.env): number | null {
  const raw = env.AI_DAILY_TOKENS_PER_USER?.trim();
  if (!raw) return DEFAULT_DAILY_TOKENS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_DAILY_TOKENS;
  return value === 0 ? null : Math.floor(value);
}

export function isUnlimitedUser(email: string, env: Record<string, string | undefined> = process.env) {
  const list = (env.AI_UNLIMITED_USERS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return list.includes(email.trim().toLowerCase());
}

export type TokenBudgetInput = {
  now: Date;
  monthTokens: number;
  monthLimit: number;
  monthResetsAt: Date;
  /** Runs started in the last 24 hours, oldest first. */
  dayRuns: { startedAt: Date; tokens: number }[];
  dayLimit: number | null;
};

export type TokenBudget =
  | {
      ok: true;
      monthTokens: number;
      dayTokens: number;
      /**
       * Tokens the next run may spend before it crosses whichever limit is nearer, or null
       * when there is none. The runner stops a run at this rather than letting one run
       * spend a whole month's allowance and only refusing the next one (D68).
       */
      remaining: number | null;
    }
  | { ok: false; which: "month" | "day"; message: string; resetsAt: Date; retryAfterSeconds: number };

/** The decision, without the database: what's been used against what's allowed. */
export function judgeTokenBudget(input: TokenBudgetInput): TokenBudget {
  const { now, monthTokens, monthLimit, monthResetsAt, dayRuns, dayLimit } = input;
  const dayTokens = dayRuns.reduce((sum, run) => sum + run.tokens, 0);
  const wait = (until: Date) => Math.max(1, Math.ceil((until.getTime() - now.getTime()) / 1000));

  if (monthTokens >= monthLimit) {
    const when = monthResetsAt.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
    return {
      ok: false,
      which: "month",
      resetsAt: monthResetsAt,
      retryAfterSeconds: wait(monthResetsAt),
      message: `You've used this month's ${monthLimit.toLocaleString("en-US")} AI tokens. They reset on ${when}.`,
    };
  }

  if (dayLimit !== null && dayTokens >= dayLimit) {
    // The window rolls: room comes back as the oldest runs pass 24 hours.
    let left = dayTokens;
    let resetsAt = new Date(now.getTime() + DAY_MS);
    for (const run of dayRuns) {
      left -= run.tokens;
      if (left < dayLimit) {
        resetsAt = new Date(run.startedAt.getTime() + DAY_MS);
        break;
      }
    }
    const seconds = wait(resetsAt);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.ceil((seconds % 3600) / 60);
    const inWords = hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
    return {
      ok: false,
      which: "day",
      resetsAt,
      retryAfterSeconds: seconds,
      message: `You've used today's ${dayLimit.toLocaleString("en-US")} AI tokens. You can send again in about ${inWords}.`,
    };
  }

  // Both limits are still clear of their ceiling here, so the nearer one is what a run
  // has to work inside.
  const monthLeft = monthLimit - monthTokens;
  const dayLeft = dayLimit === null ? null : dayLimit - dayTokens;
  return {
    ok: true,
    monthTokens,
    dayTokens,
    remaining: dayLeft === null ? monthLeft : Math.min(monthLeft, dayLeft),
  };
}

/** Reads the user's usage and judges it. */
export async function tokenBudget(user: Pick<User, "id" | "email">, now = new Date()): Promise<TokenBudget> {
  if (isUnlimitedUser(user.email)) return { ok: true, monthTokens: 0, dayTokens: 0, remaining: null };

  const { start, next } = monthBounds(now);
  const dayStart = new Date(now.getTime() - DAY_MS);
  const tokens = sql<number>`(${runs.inputTokens} + ${runs.outputTokens})::int`;

  const [[month], day] = await Promise.all([
    db
      .select({ total: sql<number>`coalesce(sum(${runs.inputTokens} + ${runs.outputTokens}), 0)::int` })
      .from(runs)
      .where(and(eq(runs.userId, user.id), gte(runs.startedAt, start))),
    db
      .select({ startedAt: runs.startedAt, tokens })
      .from(runs)
      .where(and(eq(runs.userId, user.id), gte(runs.startedAt, dayStart)))
      .orderBy(asc(runs.startedAt)),
  ]);

  return judgeTokenBudget({
    now,
    monthTokens: Number(month?.total ?? 0),
    monthLimit: getPlan(MOCK_CURRENT_PLAN_ID).allowances.tokensPerMonth,
    monthResetsAt: next,
    dayRuns: day.map((run) => ({ startedAt: run.startedAt, tokens: Number(run.tokens) })),
    dayLimit: dailyTokenLimit(),
  });
}
