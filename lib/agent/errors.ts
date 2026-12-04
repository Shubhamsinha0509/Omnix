import { APIError } from "openai";

import { CHAT_MODEL, FALLBACK_MODEL, MODEL_SETUP_MESSAGE, aiProvider, isDailyLimit, type AiProvider } from "@/lib/ai";
import { devOnly, isProduction } from "@/lib/setup";

/**
 * Explains the most common setup and service problems in plain words.
 * Status codes: https://console.groq.com/docs/errors, https://openrouter.ai/docs/api-reference/errors
 *
 * Worded for whoever is reading (D60): locally, the developer, who is told which setting to
 * change; in production, a user, who can't change any of it. There the account's problems
 * (key, credit, model) all read as "unavailable"; the run's log keeps the real error.
 */
export function friendlyModelError(
  error: unknown,
  production: boolean = isProduction(),
  provider: AiProvider = aiProvider(),
  model: string = CHAT_MODEL,
) {
  const message = String((error as { message?: unknown })?.message ?? "");
  const pick = (dev: string, prod: string) => devOnly(dev, prod, production);
  const { name, keyVar, keysUrl, modelsUrl, limitsUrl } = provider;

  // Refused before any call (D59). Matched on the message too: a background run's error
  // arrives as plain JSON. The detail names env vars, so it stays in the server log.
  if (message.startsWith("Model setup:")) return MODEL_SETUP_MESSAGE;

  // OpenRouter's free models' daily allowance, worth naming exactly: waiting won't help.
  // (Production refuses those models, so this is a local message.)
  if (/free-models-per-day/i.test(message)) {
    return pick(
      "The free model's daily limit on OpenRouter is used up. It resets each day; or switch to Groq's free tier " +
        "(AI_PROVIDER=groq and GROQ_API_KEY in .env).",
      MODEL_SETUP_MESSAGE,
    );
  }

  // Groq checks the tool call the model wrote and refuses one it can't parse. The model
  // slipped, not the setup: another try usually works.
  if (/tool_use_failed|failed to call a function|tool call validation failed|not in request\.tools|tool choice is none|output_parse_failed|could not be parsed/i.test(message)) {
    return pick(
      `${model} wrote a tool call ${name} couldn't read. Try again; if it keeps happening, try another model in AI_MODEL (${modelsUrl}).`,
      "The AI tripped over its own tool call. Please try again.",
    );
  }

  // A daily allowance spent, on the fallback too if there is one (D69): waiting a minute
  // won't help, so don't say it will.
  if (isDailyLimit(error)) {
    return pick(
      `${name}'s daily limit for "${model}"${FALLBACK_MODEL ? ` and the fallback "${FALLBACK_MODEL}"` : ""} is used up (${limitsUrl}). ` +
        "It frees up over 24 hours from when it was used.",
      "The AI has used up its free allowance for today. Please try again in a few hours.",
    );
  }

  // In a background task the error has been through Inngest's step storage as plain JSON
  // and is no longer an APIError; its status survives at the start of the message
  // ("429 Rate limit exceeded…"), so read it from there.
  const status =
    error instanceof APIError
      ? error.status
      : typeof (error as { status?: unknown })?.status === "number"
        ? (error as { status: number }).status
        : Number(/^(\d{3})\b/.exec(message)?.[1]) || undefined;

  if (status !== undefined) {
    switch (status) {
      case 400:
        return pick(
          `${name} rejected the request. The model may not support tool calling: check AI_MODEL in .env (${modelsUrl}).`,
          "The AI couldn't handle this request. Please try again.",
        );
      case 401:
        return pick(`${name} rejected the key. Check that ${keyVar} in .env is correct and still active (${keysUrl}).`, MODEL_SETUP_MESSAGE);
      case 402:
        return pick(`Your ${name} account is out of credit (${limitsUrl}).`, MODEL_SETUP_MESSAGE);
      case 403:
        return "This request was blocked by the AI provider (often its content moderation).";
      case 404:
        return pick(`The model "${model}" isn't available on ${name}. Pick another id from ${modelsUrl} and set AI_MODEL in .env.`, MODEL_SETUP_MESSAGE);
      case 408:
        return "The model took too long to respond. Please try again.";
      case 413:
        // Groq's free tier caps tokens per minute; a long chat or a big tool result can pass it.
        return pick(
          `The request was bigger than ${name} allows for "${model}" (on the free tier, tokens per minute: ${limitsUrl}). Start a new chat, or try again in a minute.`,
          "This chat has grown too long for the AI. Start a new chat, or try again in a minute.",
        );
      case 429:
        return pick(
          `You've hit ${name}'s rate limit (${limitsUrl}). Wait a minute and try again; a daily limit resets the next day.`,
          "The AI is busy right now. Please wait a moment and try again.",
        );
      case 498:
        // Groq: its capacity for this model is full right now.
        return "The AI provider is at capacity right now. Please try again shortly.";
      case 502:
        return pick(`The provider behind "${model}" returned an error. Try again, or switch AI_MODEL in .env.`, "The AI provider returned an error. Please try again.");
      case 503:
        return pick(`"${model}" isn't available on ${name} right now. Try again shortly, or switch AI_MODEL in .env.`, "The AI provider is unavailable right now. Please try again shortly.");
      default:
        return `The AI provider returned an error (${status}). Please try again.`;
    }
  }
  return "Something went wrong while generating a reply. Please try again.";
}
