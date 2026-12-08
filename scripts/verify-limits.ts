/**
 * Rate limits (lib/rate-limit.ts), the monthly VM time cap (lib/vm-usage.ts) and the AI
 * token limits per user (lib/token-budget.ts).
 *
 *   npm run verify:limits             no VM is started
 *   npm run verify:limits -- --live   also starts one real VM for about a minute
 *
 * Works on a throwaway agent and its own usage rows, and removes them at the end.
 */
import { createRequire, register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

register(pathToFileURL(path.join(import.meta.dirname, "ts-alias-hook.mjs")));
const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(path.resolve(import.meta.dirname, ".."), true, { info() {}, error() {} });

const live = process.argv.includes("--live");
let passed = 0;
let failed = 0;
function check(name: string, condition: unknown, detail?: unknown) {
  if (condition) passed++;
  else failed++;
  console.log(`  ${condition ? "ok  " : "FAIL"} ${name}${condition || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

async function main() {
  const { rateLimit, RATE_LIMITS } = await import("@/lib/rate-limit");
  const usage = await import("@/lib/vm-usage");
  const vmLib = await import("@/lib/sandbox");
  const { db, users, agents, rateLimits, runs, vmUsage, subscriptions } = await import("@/db");
  const { asc, eq, like, and, gte } = await import("drizzle-orm");

  const [user] = await db.select().from(users).orderBy(asc(users.id)).limit(1);
  const [agent] = await db.insert(agents).values({ userId: user.id, name: "Limits check (temporary)" }).returning();
  const fakeUser = 900_000_000 + Math.floor(Math.random() * 1000);
  const insertedUsage: string[] = [];
  const addUsage = async (seconds: number) => {
    const now = new Date();
    const [row] = await db
      .insert(vmUsage)
      .values({ userId: user.id, agentId: agent.id, startedAt: new Date(now.getTime() - seconds * 1000), endedAt: now, seconds })
      .returning();
    insertedUsage.push(row.id);
  };

  try {
    console.log("\n== Rate limits");
    const { limit } = RATE_LIMITS.chatPerMinute;
    const results = [];
    for (let i = 0; i <= limit; i++) results.push(await rateLimit(fakeUser, "chatPerMinute"));
    check(`the first ${limit} messages in a minute go through`, results.slice(0, limit).every((r) => r.ok));
    const last = results[limit];
    check("the next one is refused", !last.ok, last);
    check("with a plain reason and a wait", !last.ok && /more than 10 messages a minute/.test(last.error) && last.retryAfterSeconds > 0, last);
    check("other limits are counted separately", (await rateLimit(fakeUser, "vmActionPerMinute")).ok);
    const parallel = await Promise.all(Array.from({ length: 8 }, () => rateLimit(fakeUser + 1, "runNowPerMinute")));
    check("parallel requests count exactly (5 of 8 allowed)", parallel.filter((r) => r.ok).length === RATE_LIMITS.runNowPerMinute.limit, parallel.filter((r) => r.ok).length);

    console.log("\n== VM time cap");
    const before = await usage.vmBudget(user.id);
    console.log(`       this month so far: ${Math.round(before.usedSeconds / 60)} of ${before.allowanceSeconds / 60} min`);
    const room = before.leftSeconds;
    await addUsage(room);
    const full = await usage.vmBudget(user.id);
    check("usage adds up to the allowance", full.leftSeconds === 0, full);
    const refused = await vmLib.startSandbox(user.id, agent.id);
    check("Start is refused at the cap, before E2B is called", "error" in refused && refused.error.includes("minutes of VM time this month"), refused);
    const viaTool = await vmLib.sandboxForTool(user.id, agent.id);
    check("so is an agent's VM tool call", "error" in viaTool && viaTool.error.includes("VM time"), "error" in viaTool ? viaTool.error : "started");

    console.log("\n== AI tokens per user (D68)");
    const tb = await import("@/lib/token-budget");
    const now = new Date("2026-12-05T12:00:00Z");
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);
    const base = { now, monthLimit: 100_000, monthResetsAt: new Date("2027-01-01T00:00:00Z"), dayLimit: 30_000 };

    const fine = tb.judgeTokenBudget({ ...base, monthTokens: 20_000, dayRuns: [{ startedAt: hoursAgo(2), tokens: 5_000 }] });
    check("under both limits: allowed", fine.ok, fine);
    // The run ceiling the runner is given (D68): the nearer of the two limits, so one run
    // can't spend a month's allowance and leave only the next one to be refused.
    check("…and the run's ceiling is the nearer limit (day: 25,000)", fine.ok && fine.remaining === 25_000, fine);

    const month = tb.judgeTokenBudget({ ...base, monthTokens: 100_000, dayRuns: [] });
    check("month used up: refused, says when it resets", !month.ok && month.which === "month" && /100,000 AI tokens.*1 Jan/.test(month.message), month);

    const dayRuns = [
      { startedAt: hoursAgo(20), tokens: 12_000 },
      { startedAt: hoursAgo(10), tokens: 10_000 },
      { startedAt: hoursAgo(1), tokens: 9_000 },
    ];
    const day = tb.judgeTokenBudget({ ...base, monthTokens: 40_000, dayRuns });
    check("31,000 in 24 h against 30,000: refused", !day.ok && day.which === "day", day);
    check(
      "room comes back when the oldest run is 24 h old (in 4 h)",
      !day.ok && day.resetsAt.getTime() === hoursAgo(20).getTime() + 24 * 3600_000 && /about 4 h 0 min/.test(day.message),
      !day.ok && day.message,
    );

    const noDaily = tb.judgeTokenBudget({ ...base, dayLimit: null, monthTokens: 40_000, dayRuns });
    check("daily limit off (0): only the month counts", noDaily.ok, noDaily);
    check("…so the run's ceiling is what's left of the month", noDaily.ok && noDaily.remaining === 60_000, noDaily);
    const tight = tb.judgeTokenBudget({ ...base, monthTokens: 99_000, dayRuns: [] });
    check("nearly out of the month: a small ceiling, still allowed", tight.ok && tight.remaining === 1_000, tight);

    check("AI_DAILY_TOKENS_PER_USER: default 30,000", tb.dailyTokenLimit({}) === 30_000);
    check("…0 turns it off", tb.dailyTokenLimit({ AI_DAILY_TOKENS_PER_USER: "0" }) === null);
    check("…a number sets it", tb.dailyTokenLimit({ AI_DAILY_TOKENS_PER_USER: "50000" }) === 50_000);
    check("…nonsense keeps the default", tb.dailyTokenLimit({ AI_DAILY_TOKENS_PER_USER: "lots" }) === 30_000);
    check("AI_UNLIMITED_USERS matches emails, any case and spacing", tb.isUnlimitedUser("Owner@Example.com", { AI_UNLIMITED_USERS: "a@b.c, owner@example.com" }));
    check("…and no one else", !tb.isUnlimitedUser("other@example.com", { AI_UNLIMITED_USERS: "owner@example.com" }));

    console.log("\n== Which plan a user is on");
    const billing = await import("@/lib/billing");
    const soon = new Date(Date.now() + 7 * 86_400_000);
    const past = new Date(Date.now() - 7 * 86_400_000);
    check("no row at all is Free", billing.planIdFor(undefined) === "free");
    check("an active row is its plan", billing.planIdFor({ planId: "pro", status: "active", currentPeriodEnd: soon }) === "pro");
    check("cancelled keeps the plan to the end of the paid period", billing.planIdFor({ planId: "pro", status: "canceled", currentPeriodEnd: soon }) === "pro");
    check("…and is Free once that has passed", billing.planIdFor({ planId: "pro", status: "canceled", currentPeriodEnd: past }) === "free");
    check("…and with no period at all", billing.planIdFor({ planId: "pro", status: "canceled", currentPeriodEnd: null }) === "free");
    check("a payment that hasn't gone through falls back to Free allowances", billing.planIdFor({ planId: "power", status: "past_due", currentPeriodEnd: soon }) === "free");
    const quietWarn = console.warn;
    console.warn = () => {};
    check("a plan we no longer have reads as Free rather than throwing", billing.planIdFor({ planId: "enterprise", status: "active", currentPeriodEnd: soon }) === "free");
    console.warn = quietWarn;

    // From the database: the limits read the user's own plan, not a hard-coded one (R-03).
    check("by default this user is on Free", (await billing.planFor(user.id)).id === "free");
    const freeVmAllowance = await usage.vmAllowanceSeconds(user.id);
    await db.insert(subscriptions).values({ userId: user.id, planId: "pro" }).onConflictDoUpdate({ target: subscriptions.userId, set: { planId: "pro", status: "active" } });
    try {
      // planFor is React-cached per render; outside one it calls through, so this re-reads.
      const pro = await billing.planFor(user.id);
      check("a row moves them to Pro", pro.id === "pro", pro.id);
      check("the VM allowance follows the plan, not a constant", (await usage.vmAllowanceSeconds(user.id)) === pro.allowances.vmMinutesPerMonth * 60 && freeVmAllowance !== (await usage.vmAllowanceSeconds(user.id)), { freeVmAllowance });
      const onPro = await tb.tokenBudget(user);
      check("and so does the monthly token allowance", onPro.ok || /2,000,000/.test(onPro.message), onPro);
    } finally {
      await db.delete(subscriptions).where(eq(subscriptions.userId, user.id));
    }

    // From the database: a run's tokens count, for this user only.
    const savedUnlimited = process.env.AI_UNLIMITED_USERS;
    delete process.env.AI_UNLIMITED_USERS;
    try {
      const before = await tb.tokenBudget(user);
      await db.insert(runs).values({ agentId: agent.id, userId: user.id, trigger: "chat", status: "succeeded", inputTokens: 1_000, outputTokens: 234 });
      const after = await tb.tokenBudget(user);
      if (before.ok && after.ok) {
        check("a finished run's 1,234 tokens count for the day and the month", after.dayTokens - before.dayTokens === 1_234 && after.monthTokens - before.monthTokens === 1_234, { before, after });
      } else {
        check("this account is already over a limit, and stays refused", !after.ok, after);
        console.log(`       (${!after.ok ? after.message : ""})`);
      }
      process.env.AI_UNLIMITED_USERS = user.email;
      check("an account in AI_UNLIMITED_USERS is never refused", (await tb.tokenBudget(user)).ok);
    } finally {
      if (savedUnlimited === undefined) delete process.env.AI_UNLIMITED_USERS;
      else process.env.AI_UNLIMITED_USERS = savedUnlimited;
    }

    if (live) {
      console.log("\n== Stops at the cap (live)");
      // Leave 30 seconds of the allowance.
      await db.delete(vmUsage).where(eq(vmUsage.id, insertedUsage.pop()!));
      await addUsage(Math.max(0, room - 30));
      const started = await vmLib.startSandbox(user.id, agent.id);
      check("starts with 30 seconds left", "vm" in started && started.vm.status === "running", started);
      const until = "vm" in started && started.vm.expiresAt ? new Date(started.vm.expiresAt).getTime() - Date.now() : -1;
      check("…and is set to stop at the cap, not after 10 idle minutes", until > 0 && until <= 35_000, Math.round(until / 1000));
      console.log("       waiting 50 s for E2B to stop it…");
      await new Promise((r) => setTimeout(r, 50_000));
      const after = await vmLib.getSandbox(user.id, agent.id);
      check("E2B stopped it at the cap (files kept)", after.status === "paused", after.status);
      const recorded = await db
        .select()
        .from(vmUsage)
        .where(and(eq(vmUsage.agentId, agent.id), gte(vmUsage.seconds, 20)));
      check("that stretch was recorded for the month", recorded.some((r) => r.seconds <= 40 && !insertedUsage.includes(r.id)), recorded.map((r) => r.seconds));
      check("and nothing more can start", "error" in (await vmLib.startSandbox(user.id, agent.id)));
    } else {
      console.log("\n(skipping the live check; pass --live to start a real VM for about a minute)");
    }
  } finally {
    await vmLib.destroySandbox(user.id, agent.id);
    await db.delete(vmUsage).where(eq(vmUsage.agentId, agent.id));
    await db.delete(agents).where(eq(agents.id, agent.id));
    await db.delete(rateLimits).where(like(rateLimits.key, `%:${fakeUser}:%`));
    await db.delete(rateLimits).where(like(rateLimits.key, `%:${fakeUser + 1}:%`));
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
