/**
 * A chat turn's deadline (D58): with the real runner, against a fake model on localhost
 * that keeps asking for a tool. No real model is called and no money is spent.
 *
 *   npm run verify:deadline
 *
 * Uses a throwaway agent, deleted at the end.
 */
import http from "node:http";
import { createRequire, register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

register(pathToFileURL(path.join(import.meta.dirname, "ts-alias-hook.mjs")));
const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(path.resolve(import.meta.dirname, ".."), true, { info() {}, error() {} });

let passed = 0;
let failed = 0;
function check(name: string, condition: unknown, detail?: unknown) {
  if (condition) passed++;
  else failed++;
  console.log(`  ${condition ? "ok  " : "FAIL"} ${name}${condition || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

/** A stand-in for the AI provider: asks for `time.now` until it has a tool result, then answers. */
function fakeModel() {
  let requests = 0;
  /** Models whose daily limit is spent: refused like Groq refuses them (D69). */
  const exhausted = new Set<string>();
  const asked: string[] = [];
  /** How many tools each request offered, so a "answer now" turn can be told apart. */
  const offered: number[] = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests++;
      const request = JSON.parse(body || "{}") as {
        model?: string;
        messages?: { role: string; content?: unknown }[];
        tools?: unknown[];
      };
      asked.push(request.model ?? "");
      offered.push(request.tools?.length ?? 0);
      if (exhausted.has(request.model ?? "")) {
        const message = `Rate limit reached for model \`${request.model}\` on tokens per day (TPD): Limit 200000, Used 199990, Requested 900. Please try again in 7m26.4s.`;
        res.writeHead(429, { "Content-Type": "application/json", "retry-after": "447", "x-should-retry": "false" });
        res.end(JSON.stringify({ error: { message, type: "tokens", code: "rate_limit_exceeded" } }));
        return;
      }
      // The runner may add a system note after the results (D65's lookups left), so skip those.
      // A last turn has its tool history flattened (`flattenToolHistory`), so the result
      // arrives as a user message rather than a tool one — a real model sees a result
      // either way and answers, and so does this one.
      const last = request.messages?.findLast((message) => message.role !== "system");
      const answered =
        last?.role === "tool" ||
        (typeof last?.content === "string" && last.content.startsWith("[Result of "));
      const chunk = (delta: object, finish: string | null, usage?: object) =>
        `data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 0, model: "fake", choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) })}\n\n`;
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      if (answered) {
        res.write(chunk({ role: "assistant", content: "It is now." }, null));
        res.write(chunk({}, "stop", { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }));
      } else {
        res.write(chunk({ role: "assistant", tool_calls: [{ index: 0, id: `call_${requests}`, type: "function", function: { name: "time_now", arguments: "{}" } }] }, null));
        res.write(chunk({}, "tool_calls", { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }));
      }
      res.end("data: [DONE]\n\n");
    });
  });
  return {
    server,
    exhausted,
    asked,
    offered,
    count: () => requests,
    reset: () => {
      requests = 0;
      asked.length = 0;
      offered.length = 0;
    },
  };
}

async function main() {
  const model = fakeModel();
  await new Promise<void>((resolve) => model.server.listen(0, "127.0.0.1", resolve));
  const port = (model.server.address() as { port: number }).port;
  process.env.AI_BASE_URL = `http://127.0.0.1:${port}/v1`;
  process.env.AI_PROVIDER = "groq";
  process.env.GROQ_API_KEY = "fake-key-for-local-test";

  const { runAgent, LIMITS } = await import("@/lib/agent/runner");
  const { db, users, agents, runSteps } = await import("@/db");
  const { asc, eq } = await import("drizzle-orm");

  const [user] = await db.select().from(users).orderBy(asc(users.id)).limit(1);
  const [agent] = await db.insert(agents).values({ userId: user.id, name: "Deadline check (temporary)" }).returning();

  const turn = async (deadlineAt?: number, tokenCeiling?: number | null) => {
    model.reset();
    const notes: string[] = [];
    const tools: string[] = [];
    const outcome = await runAgent({
      agent,
      user,
      trigger: "chat",
      history: [{ role: "user", content: "What time is it?" }],
      timezone: "UTC",
      signal: new AbortController().signal,
      emit: (event) => {
        if (event.t === "note") notes.push(event.v);
        if (event.t === "activity" && event.status === "done") tools.push(event.tool);
      },
      deadlineAt,
      tokenCeiling,
    });
    const reasons = (await db.select().from(runSteps).where(eq(runSteps.runId, outcome.runId)))
      .filter((s) => s.type === "error")
      .map((s) => (s.payload as { reason?: string }).reason);
    return { outcome, notes, tools, modelCalls: model.count(), reasons };
  };

  try {
    console.log("\n== No deadline (a background run)");
    const free = await turn();
    check("finishes normally: tool, then answer", free.outcome.status === "succeeded" && free.outcome.reply === "It is now." && free.tools.includes("time.now"), free);

    console.log("\n== Plenty of time");
    const roomy = await turn(Date.now() + 5 * 60_000);
    check("same result well inside the deadline", roomy.outcome.reply === "It is now." && roomy.notes.length === 0, roomy);

    console.log("\n== Time for one model turn, not for a tool");
    const tight = await turn(Date.now() + LIMITS.timeReserveMs + 5_000);
    check("the model is asked once", tight.modelCalls === 1, tight.modelCalls);
    check("the tool isn't started", !tight.tools.includes("time.now"), tight.tools);
    check("the user is told to say continue", tight.notes.some((n) => n.includes('Send "continue"')), tight.notes);
    check("the run ends as stopped, not failed, logged as a time limit", tight.outcome.status === "cancelled" && tight.reasons.includes("time_limit"), tight);

    console.log("\n== Already past the reserve");
    const late = await turn(Date.now() + 1_000);
    check("no model call at all", late.modelCalls === 0, late.modelCalls);
    check("and the same clear note", late.notes.some((n) => n.includes('Send "continue"')), late.notes);

    // The fake model reports 1 prompt + 1 completion token per turn, so a turn costs 2.
    console.log("\n== The run's token ceiling (D68)");
    const roomyTokens = await turn(undefined, 100_000);
    check(
      "a ceiling far above the run: finishes normally, tools offered",
      roomyTokens.outcome.status === "succeeded" && roomyTokens.outcome.reply === "It is now." && model.offered[0] > 0,
      { reply: roomyTokens.outcome.reply, offered: model.offered },
    );
    check("…and nothing is logged against the budget", !roomyTokens.reasons.includes("token_budget"), roomyTokens.reasons);
    check("…and the user isn't warned about tokens they have plenty of", roomyTokens.notes.length === 0, roomyTokens.notes);

    const nearCeiling = await turn(undefined, 500);
    check(
      "inside the reserve: every turn is offered no tools, so it answers with what it has",
      nearCeiling.outcome.status === "succeeded" &&
        nearCeiling.outcome.reply === "It is now." &&
        model.offered.every((count) => count === 0),
      { reply: nearCeiling.outcome.reply, offered: model.offered },
    );
    check(
      "…and says why its tools went quiet, rather than answering inexplicably uninformed",
      nearCeiling.notes.some((n) => n.includes("low on AI tokens")),
      nearCeiling.notes,
    );
    check(
      "…once for the run, not once a turn",
      nearCeiling.notes.filter((n) => n.includes("low on AI tokens")).length === 1,
      nearCeiling.notes,
    );

    const spent = await turn(undefined, 2);
    check("one turn's worth of ceiling: the model is asked once", spent.modelCalls === 1, spent.modelCalls);
    check("the run stops instead of buying another turn, logged as the budget", spent.reasons.includes("token_budget"), spent.reasons);
    check("the user is told it stopped, and pointed at their usage", spent.notes.some((n) => n.includes("stopped here") && n.includes("Usage page")), spent.notes);
    check("it ends as stopped, not failed — the agent didn't break", spent.outcome.status === "cancelled", spent.outcome);

    const noCeiling = await turn(undefined, null);
    check("no ceiling (an unlimited user): unbounded as before", noCeiling.outcome.status === "succeeded" && !noCeiling.reasons.includes("token_budget"), noCeiling);

    // Last: once the main model is resting, it stays resting for this process.
    console.log("\n== The main model's daily limit (D69)");
    const { CHAT_MODEL, FALLBACK_MODEL } = await import("@/lib/ai");
    check(`main ${CHAT_MODEL}, fallback ${FALLBACK_MODEL}`, Boolean(FALLBACK_MODEL) && FALLBACK_MODEL !== CHAT_MODEL);
    model.exhausted.add(CHAT_MODEL);
    const quiet = console.warn;
    console.warn = () => {};
    const fellBack = await turn();
    console.warn = quiet;
    check("the turn still succeeds", fellBack.outcome.status === "succeeded" && fellBack.outcome.reply === "It is now.", fellBack);
    check(
      "the main model is asked once, then only the fallback",
      JSON.stringify(model.asked) === JSON.stringify([CHAT_MODEL, FALLBACK_MODEL, FALLBACK_MODEL]),
      model.asked,
    );
    const logged = (await db.select().from(runSteps).where(eq(runSteps.runId, fellBack.outcome.runId)))
      .filter((s) => s.type === "model")
      .map((s) => (s.payload as { model?: string }).model);
    check("the run log says which turns the fallback answered", logged.length === 2 && logged.every((m) => m === FALLBACK_MODEL), logged);

    model.exhausted.add(FALLBACK_MODEL!);
    const bothOut = await turn();
    check("both out: the run fails with today's-allowance message, not 'wait a moment'", bothOut.outcome.status === "failed" && /daily limit|allowance for today/i.test(bothOut.notes.join(" ") + String(bothOut.outcome.error)), bothOut);
  } finally {
    await db.delete(agents).where(eq(agents.id, agent.id));
    model.server.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
