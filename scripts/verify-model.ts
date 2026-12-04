/**
 * The AI provider and model setup (lib/ai.ts): which provider is used (D63), what production
 * refuses (D59), and what each reader is told when something is wrong (D60). In-process: no
 * database, no network, no model call.
 *
 *   npm run verify:model
 */
import path from "node:path";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register(pathToFileURL(path.join(import.meta.dirname, "ts-alias-hook.mjs")));

let passed = 0;
let failed = 0;
function check(name: string, condition: unknown, detail?: unknown) {
  if (condition) passed++;
  else failed++;
  console.log(`  ${condition ? "ok  " : "FAIL"} ${name}${condition || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

const PAID = "deepseek/deepseek-chat-v3.1";
const GROQ_MODEL = "openai/gpt-oss-120b";

async function main() {
  const ai = await import("@/lib/ai");
  const { isProduction, modelConfigProblem, getModelClient, ModelSetupError, MODEL_SETUP_MESSAGE, aiProvider, resolveModel, AI_PROVIDERS } = ai;
  const { friendlyModelError } = await import("@/lib/agent/errors");

  console.log("\n== Where counts as production");
  check("development is not", !isProduction({ NODE_ENV: "development" }));
  check("NODE_ENV=production is", isProduction({ NODE_ENV: "production" }));
  check("a Vercel preview is", isProduction({ VERCEL_ENV: "preview" }));
  check("Vercel development is not", !isProduction({ VERCEL_ENV: "development" }));

  console.log("\n== Which provider (D63)");
  check("nothing set: Groq", aiProvider({}).id === "groq");
  check("a Groq key: Groq", aiProvider({ GROQ_API_KEY: "k" }).id === "groq");
  check("only an OpenRouter key: OpenRouter, as before D63", aiProvider({ OPENROUTER_API_KEY: "k" }).id === "openrouter");
  check("both keys: Groq", aiProvider({ GROQ_API_KEY: "k", OPENROUTER_API_KEY: "k" }).id === "groq");
  check("AI_PROVIDER wins", aiProvider({ AI_PROVIDER: "OpenRouter", GROQ_API_KEY: "k" }).id === "openrouter");
  check("an unknown AI_PROVIDER falls back to the keys", aiProvider({ AI_PROVIDER: "gemini", OPENROUTER_API_KEY: "k" }).id === "openrouter");

  console.log("\n== Which model");
  check("Groq's default", resolveModel({ GROQ_API_KEY: "k" }) === AI_PROVIDERS.groq.defaultModel);
  check("AI_MODEL, with no slash, on Groq", resolveModel({ GROQ_API_KEY: "k", AI_MODEL: "llama-3.3-70b-versatile" }) === "llama-3.3-70b-versatile");
  check("OPENROUTER_MODEL still works on OpenRouter", resolveModel({ OPENROUTER_API_KEY: "k", OPENROUTER_MODEL: PAID }) === PAID);
  check("…but isn't read for Groq", resolveModel({ GROQ_API_KEY: "k", OPENROUTER_MODEL: PAID }) === AI_PROVIDERS.groq.defaultModel);
  check("AI_MODEL beats OPENROUTER_MODEL", resolveModel({ OPENROUTER_API_KEY: "k", OPENROUTER_MODEL: "a/b", AI_MODEL: PAID }) === PAID);
  const realWarn = console.warn;
  console.warn = () => {};
  check("an OpenRouter id needs a slash", resolveModel({ OPENROUTER_API_KEY: "k", AI_MODEL: "deepseek" }) === AI_PROVIDERS.openrouter.defaultModel);
  console.warn = realWarn;

  console.log("\n== What production accepts");
  check("locally, anything goes", modelConfigProblem({ NODE_ENV: "development", OPENROUTER_API_KEY: "k", AI_MODEL: "x/y:free" }) === null);
  const prod = (env: Record<string, string>) => modelConfigProblem({ NODE_ENV: "production", ...env });
  check("no model named is refused", /not set/.test(prod({ GROQ_API_KEY: "k" }) ?? ""), prod({ GROQ_API_KEY: "k" }));
  check("blank is refused", /not set/.test(prod({ GROQ_API_KEY: "k", AI_MODEL: "  " }) ?? ""));
  check("Groq with a named model passes, free tier included", prod({ GROQ_API_KEY: "k", AI_MODEL: GROQ_MODEL }) === null, prod({ GROQ_API_KEY: "k", AI_MODEL: GROQ_MODEL }));
  check("an unknown AI_PROVIDER is refused", /isn't one Omnix knows/.test(prod({ AI_PROVIDER: "gemini", AI_MODEL: GROQ_MODEL }) ?? ""));
  check("a malformed OpenRouter id is refused", /doesn't look like/.test(prod({ OPENROUTER_API_KEY: "k", AI_MODEL: "deepseek" }) ?? ""));
  check("an OpenRouter :free model is refused", /free OpenRouter model/.test(prod({ OPENROUTER_API_KEY: "k", AI_MODEL: "nvidia/nemotron-3-ultra-550b-a55b:free" }) ?? ""));
  check("OpenRouter's free router is refused", /free OpenRouter model/.test(prod({ OPENROUTER_API_KEY: "k", AI_MODEL: "openrouter/free" }) ?? ""));
  check("…also through the old OPENROUTER_MODEL", /free OpenRouter model/.test(prod({ OPENROUTER_API_KEY: "k", OPENROUTER_MODEL: "x/y:free" }) ?? ""));
  check("a paid OpenRouter model passes", prod({ OPENROUTER_API_KEY: "k", AI_MODEL: PAID }) === null);

  console.log("\n== Every model call is guarded");
  const saved = { ...process.env };
  Object.assign(process.env, { NODE_ENV: "production", AI_PROVIDER: "openrouter", AI_MODEL: "x/y:free", OPENROUTER_API_KEY: "fake" });
  let thrown: unknown;
  try {
    getModelClient();
  } catch (error) {
    thrown = error;
  }
  check("getModelClient throws ModelSetupError", thrown instanceof ModelSetupError, String(thrown));
  check("users see the plain message, not env var names", friendlyModelError(thrown) === MODEL_SETUP_MESSAGE);
  const viaInngest = JSON.parse(JSON.stringify({ name: (thrown as Error)?.name, message: (thrown as Error)?.message }));
  check("…also after a background run's JSON round trip", friendlyModelError(viaInngest) === MODEL_SETUP_MESSAGE);
  Object.assign(process.env, { AI_PROVIDER: "groq", AI_MODEL: GROQ_MODEL, GROQ_API_KEY: "fake" });
  let client: unknown;
  try {
    client = getModelClient();
  } catch (error) {
    client = error;
  }
  check("with Groq and a named model the client is created", !(client instanceof Error), String(client));
  check("…pointed at Groq", (client as { baseURL?: string })?.baseURL === AI_PROVIDERS.groq.baseURL, (client as { baseURL?: string })?.baseURL);
  process.env = saved;

  // D60: what the reader is told depends on who is reading.
  const { modelNotice } = ai;
  const { setupNotice, devOnly } = await import("@/lib/setup");
  const { APIError } = await import("openai");
  const realError = console.error;
  const logged: string[] = [];
  console.error = (...args: unknown[]) => void logged.push(args.map(String).join(" "));

  console.log("\n== Setup notices (D60)");
  const devNoKey = modelNotice({ NODE_ENV: "development" });
  check("locally, no key: asks for GROQ_API_KEY", /GROQ_API_KEY/.test(devNoKey ?? ""), devNoKey);
  const devOpenRouter = modelNotice({ NODE_ENV: "development", AI_PROVIDER: "openrouter" });
  check("…or OPENROUTER_API_KEY when that's the provider", /OPENROUTER_API_KEY/.test(devOpenRouter ?? ""), devOpenRouter);
  const prodNoKey = modelNotice({ NODE_ENV: "production" });
  check("in production, no key: a plain notice", prodNoKey === "AI isn't available on this server right now.", prodNoKey);
  check("…and the server log names the setting", logged.some((line) => line.includes("GROQ_API_KEY")), logged);
  const prodFree = modelNotice({ NODE_ENV: "production", OPENROUTER_API_KEY: "k", AI_MODEL: "x/y:free" });
  check("in production, an OpenRouter free model: pages show the notice too", prodFree === MODEL_SETUP_MESSAGE, prodFree);
  check("ready on Groq: no notice", modelNotice({ NODE_ENV: "production", GROQ_API_KEY: "k", AI_MODEL: GROQ_MODEL }) === null);
  check("ready on OpenRouter: no notice", modelNotice({ NODE_ENV: "production", OPENROUTER_API_KEY: "k", AI_MODEL: PAID }) === null);
  check("locally, a key and no model: ready", modelNotice({ NODE_ENV: "development", GROQ_API_KEY: "k" }) === null);
  check("VMs, locally", setupNotice("VMs", "add E2B_API_KEY.", false) === "VMs aren't set up yet: add E2B_API_KEY.");
  check("VMs, in production", setupNotice("VMs", "add E2B_API_KEY.", true) === "VMs aren't available on this server right now.");
  check("devOnly picks by reader", devOnly("dev", "prod", false) === "dev" && devOnly("dev", "prod", true) === "prod");

  console.log("\n== Model errors (D60)");
  const groq = aiProvider({ AI_PROVIDER: "groq" });
  const openrouter = aiProvider({ AI_PROVIDER: "openrouter" });
  const apiError = (status: number, message = "x") => new APIError(status, { message }, message, new Headers());
  const leaks = (text: string) => /\.env|OPENROUTER_|GROQ_|AI_MODEL|AI_PROVIDER|lib\/ai\.ts|CHAT_MODEL/.test(text);
  const statuses = [400, 401, 402, 403, 404, 408, 413, 429, 498, 502, 503, 500];
  for (const provider of [groq, openrouter]) {
    const prodTexts = statuses.map((status) => friendlyModelError(apiError(status), true, provider));
    check(`${provider.name}: in production, no error names a setting or file`, prodTexts.every((text) => !leaks(text)), prodTexts.filter(leaks));
    check(`${provider.name}: locally, a rejected key names ${provider.keyVar}`, friendlyModelError(apiError(401), false, provider).includes(provider.keyVar));
  }
  check("in production, a rejected key reads as unavailable", friendlyModelError(apiError(401), true, groq) === MODEL_SETUP_MESSAGE);
  check("in production, no credit reads as unavailable", friendlyModelError(apiError(402), true, openrouter) === MODEL_SETUP_MESSAGE);
  check("Groq's rate limit is named locally", /Groq's rate limit/.test(friendlyModelError(apiError(429), false, groq)));
  check("a too-large request says to start a new chat", /new chat/.test(friendlyModelError(apiError(413), true, groq)));
  const badCall = friendlyModelError(apiError(400, "tool_use_failed: Failed to call a function"), true, groq);
  check("a tool call the model botched: try again, not a setup problem", /try again/i.test(badCall) && badCall !== MODEL_SETUP_MESSAGE, badCall);
  const unparsed = { message: "Parsing failed. The model generated output that could not be parsed.", code: "output_parse_failed" };
  check("output Groq couldn't parse reads as a slip too", /try again/i.test(friendlyModelError(unparsed, true, groq)));
  const { isToolSlip } = await import("@/lib/agent/runner");
  check("…and is retried like one", isToolSlip(unparsed) && !isToolSlip(apiError(429)));
  check("a background run's error (status in the message) maps the same", friendlyModelError({ message: "401 Unauthorized" }, true, groq) === MODEL_SETUP_MESSAGE);
  console.error = realError;

  console.log("\n== Request size budget (D64)");
  const { requestTokenBudget } = ai;
  const { fitToBudget } = await import("@/lib/agent/context-budget");
  check("Groq: 5,000 tokens", requestTokenBudget({ GROQ_API_KEY: "k" }) === 5_000);
  check("OpenRouter: no limit", requestTokenBudget({ OPENROUTER_API_KEY: "k" }) === null);
  check("AI_REQUEST_TOKENS overrides", requestTokenBudget({ GROQ_API_KEY: "k", AI_REQUEST_TOKENS: "30000" }) === 30_000);
  check("…but not with nonsense", requestTokenBudget({ GROQ_API_KEY: "k", AI_REQUEST_TOKENS: "lots" }) === 5_000);

  console.log("\n== Web lookups per chat answer (D65)");
  const { chatWebLookupLimit } = ai;
  check("Groq: 1", chatWebLookupLimit({ GROQ_API_KEY: "k" }) === 1);
  check("OpenRouter: no limit", chatWebLookupLimit({ OPENROUTER_API_KEY: "k" }) === null);
  check("AI_CHAT_WEB_LOOKUPS overrides", chatWebLookupLimit({ GROQ_API_KEY: "k", AI_CHAT_WEB_LOOKUPS: "4" }) === 4);
  check("0 means no limit", chatWebLookupLimit({ GROQ_API_KEY: "k", AI_CHAT_WEB_LOOKUPS: "0" }) === null);
  check("…and nonsense is ignored", chatWebLookupLimit({ GROQ_API_KEY: "k", AI_CHAT_WEB_LOOKUPS: "many" }) === 1);

  console.log("\n== Reasoning effort (D65)");
  const { reasoningEffort } = ai;
  check("gpt-oss on Groq: low", reasoningEffort({ GROQ_API_KEY: "k" }) === "low");
  check("another Groq model: left to Groq", reasoningEffort({ GROQ_API_KEY: "k", AI_MODEL: "qwen/qwen3-32b" }) === undefined);
  check("OpenRouter: left to the provider", reasoningEffort({ OPENROUTER_API_KEY: "k" }) === undefined);
  check("AI_REASONING_EFFORT sets it", reasoningEffort({ GROQ_API_KEY: "k", AI_REASONING_EFFORT: "High" }) === "high");
  check("…'default' sends nothing", reasoningEffort({ GROQ_API_KEY: "k", AI_REASONING_EFFORT: "default" }) === undefined);

  console.log("\n== Fallback model at the daily limit (D69)");
  const { resolveFallbackModel, isDailyLimit, dailyLimitWaitMs, activeModel, restMainModel, CHAT_MODEL, FALLBACK_MODEL } = ai;
  check("Groq: gpt-oss-20b", resolveFallbackModel({ GROQ_API_KEY: "k" }) === "openai/gpt-oss-20b");
  check("OpenRouter: none", resolveFallbackModel({ OPENROUTER_API_KEY: "k" }) === null);
  check("AI_FALLBACK_MODEL names another", resolveFallbackModel({ GROQ_API_KEY: "k", AI_FALLBACK_MODEL: "qwen/qwen3-32b" }) === "qwen/qwen3-32b");
  check("…'none' turns it off", resolveFallbackModel({ GROQ_API_KEY: "k", AI_FALLBACK_MODEL: "none" }) === null);
  check("never the main model itself", resolveFallbackModel({ GROQ_API_KEY: "k", AI_MODEL: "openai/gpt-oss-20b" }) === null);
  const tpdText =
    "429 Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` service tier `on_demand` on tokens per day (TPD): " +
    "Limit 200000, Used 199539, Requested 1204. Please try again in 7m26.4s.";
  const tpd = new APIError(429, { message: tpdText }, tpdText, new Headers({ "retry-after": "447" }));
  const tpm = apiError(429, "Rate limit reached for model `openai/gpt-oss-120b` on tokens per minute (TPM): Limit 8000, Used 7000");
  check("Groq's tokens-per-day 429 is a daily limit", isDailyLimit(tpd));
  check("…and so is requests per day", isDailyLimit(apiError(429, "Rate limit reached on requests per day (RPD): Limit 1000")));
  check("tokens per minute is not (waiting helps)", !isDailyLimit(tpm));
  check("…nor another status", !isDailyLimit(apiError(413, "tokens per day")));
  check("after a background run's JSON round trip, still recognised", isDailyLimit({ message: tpdText }));
  check("the wait comes from retry-after", dailyLimitWaitMs(tpd) === 447_000);
  check("…or from Groq's wording", dailyLimitWaitMs({ message: tpdText }) === 446_400, dailyLimitWaitMs({ message: tpdText }));
  check("…in hours too", dailyLimitWaitMs({ message: "try again in 1h2m3s" }) === 3_723_000, dailyLimitWaitMs({ message: "try again in 1h2m3s" }));
  check("…or 10 minutes when unknown", dailyLimitWaitMs({ message: "per day" }) === 600_000);
  check("with no keys set, the main model is gpt-oss-120b and the fallback gpt-oss-20b", CHAT_MODEL === GROQ_MODEL && FALLBACK_MODEL === "openai/gpt-oss-20b");
  const t0 = Date.now();
  check("normally requests go to the main model", activeModel(t0) === CHAT_MODEL);
  check("at the daily limit, the fallback is returned", restMainModel(tpd, t0) === FALLBACK_MODEL);
  check("…and used for the next requests", activeModel(t0 + 60_000) === FALLBACK_MODEL);
  check("…until the limit's wait is over", activeModel(t0 + 448_000) === CHAT_MODEL);
  const dailyProd = friendlyModelError(tpd, true, groq);
  check("in production, both out: says today's allowance is used, not 'wait a moment'", /allowance for today/.test(dailyProd) && !leaks(dailyProd), dailyProd);
  check("locally, names both models", /gpt-oss-120b.*gpt-oss-20b/.test(friendlyModelError(tpd, false, groq, GROQ_MODEL)));
  check("a per-minute 429 keeps its own message", /busy right now/.test(friendlyModelError(tpm, true, groq)));

  type Msg = import("openai/resources/chat/completions").ChatCompletionMessageParam;
  const big = (n: number) => "x".repeat(n);
  const callMsg = (id: string): Msg => ({ role: "assistant", tool_calls: [{ id, type: "function", function: { name: "web_fetch", arguments: "{}" } }] });
  const toolMsg = (id: string, n: number): Msg => ({ role: "tool", tool_call_id: id, content: big(n) });
  const length = (message: Msg) => String(message.content ?? "").length;
  const convo: Msg[] = [
    { role: "system", content: "sys" },
    { role: "user", content: "old question" },
    { role: "assistant", content: "old answer" },
    { role: "user", content: "new question" },
    callMsg("a"),
    toolMsg("a", 9_000),
    callMsg("b"),
    toolMsg("b", 9_000),
  ];
  check("no budget: untouched", fitToBudget(convo, null).messages === convo);
  check("under budget: untouched", fitToBudget(convo, 100_000).messages === convo);
  const fit = fitToBudget(convo, 4_000);
  check("over budget: fits", fit.after <= 4_000 && fit.before > 4_000, { before: fit.before, after: fit.after });
  check("the already-read result is cut to an excerpt", length(fit.messages[5]) < 700 && String(fit.messages[5].content).includes("already read"));
  check("the unread result keeps most of itself", length(fit.messages[7]) > 5_000, length(fit.messages[7]));
  check("the stored conversation is not changed", length(convo[5]) === 9_000);
  check("…and the chat history survives when cutting was enough", fit.dropped === 0 && fit.messages.length === convo.length);
  const tight = fitToBudget(convo, 600);
  check("very tight: old exchanges dropped, system and the current question kept", tight.dropped === 2 && tight.messages[0].role === "system" && tight.messages[1].content === "new question", tight.messages.map((m) => m.role));
  check("…and every tool call still has its result", tight.messages.filter((m) => m.role === "tool").length === 2);

  const { flattenToolHistory } = await import("@/lib/agent/context-budget");
  const flat = flattenToolHistory(convo);
  check("last turn: no tool calls or tool messages left", flat.every((m) => m.role !== "tool" && !("tool_calls" in m && m.tool_calls)), flat.map((m) => m.role));
  check("…the results kept as text, named by tool", String(flat[5].content).startsWith("[Result of web_fetch]"));

  console.log("\n== Web search (D63)");
  const { webSearch } = await import("@/lib/tools/web");
  const savedKey = process.env.TAVILY_API_KEY;
  delete process.env.TAVILY_API_KEY;
  check("without TAVILY_API_KEY it isn't offered", webSearch.available?.() === false);
  const noKey = await webSearch.execute({ signal: new AbortController().signal } as never, { query: "x" });
  check("…and a call says so instead of failing", "error" in noKey && /isn't set up/.test(noKey.error), noKey);
  process.env.TAVILY_API_KEY = "tvly-fake";
  check("with a key it is", webSearch.available?.() === true);
  if (savedKey === undefined) delete process.env.TAVILY_API_KEY;
  else process.env.TAVILY_API_KEY = savedKey;

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
