import type { ChatCompletionMessageParam } from "openai/resources/chat/completions";

/**
 * Keeps one model request under the provider's size limit (D64).
 *
 * Every model turn resends the whole conversation, tool results included, so an agent that
 * searches and reads four pages sends a bigger request each turn. Groq's free tier refuses
 * any request over its tokens-per-minute limit (8,000 for every free chat model, Dec 2026)
 * with a 413 that no amount of waiting fixes. So before each call the request is fitted to a
 * budget, in the order that loses the least:
 *
 * 1. Tool results the model has **already read** (in an earlier turn) are cut to a short
 *    excerpt. It has taken from them what it needed, and can call the tool again.
 * 2. Results it hasn't read yet share what is left, each cut to an equal part.
 * 3. As a last resort, the oldest messages of the chat are dropped, whole exchanges at a
 *    time, never the last thing the user said.
 *
 * Only the copy sent to the model changes: the run's log and the stored conversation keep
 * everything. Tokens are estimated from characters (3 per token, which overestimates for
 * English, so the real request lands under the budget).
 */

const CHARS_PER_TOKEN = 3;
/** What an already-read result is cut to. */
const READ_EXCERPT_CHARS = 500;
/** The least an unread result keeps, however tight the budget. */
const MIN_UNREAD_CHARS = 1_000;

/**
 * Deliberately doesn't invite fetching it again: an earlier wording did, and on Groq the
 * model re-read the same pages until it ran out of turns.
 */
const SHORTENED = "\n…[shortened to save space: you have already read this; rely on what you took from it]";
/** For a result the model hasn't seen yet: the rest just didn't fit. */
const CUT = "\n…[the rest didn't fit the AI model's request limit]";

export type BudgetResult = {
  messages: ChatCompletionMessageParam[];
  /** Estimated tokens before and after. Equal when nothing had to change. */
  before: number;
  after: number;
  shortened: number;
  dropped: number;
};

/**
 * The conversation with its tool calls and results rewritten as plain messages, for a
 * request sent without tools (the last turn, D64). Some models (gpt-oss) keep calling
 * tools when the history is full of tool calls, even with none offered; as text, the
 * results read as what they are: material to answer from.
 */
export function flattenToolHistory(messages: ChatCompletionMessageParam[]): ChatCompletionMessageParam[] {
  const names = new Map<string, string>();
  return messages.map((message) => {
    if (message.role === "assistant" && message.tool_calls?.length) {
      const calls = message.tool_calls
        .map((call) => {
          if (call.type !== "function") return "";
          names.set(call.id, call.function.name);
          return `${call.function.name}(${call.function.arguments})`;
        })
        .filter(Boolean)
        .join("; ");
      const said = typeof message.content === "string" && message.content ? `${message.content}\n` : "";
      return { role: "assistant", content: `${said}[I used: ${calls}]` };
    }
    if (message.role === "tool") {
      const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content);
      return { role: "user", content: `[Result of ${names.get(message.tool_call_id) ?? "a tool"}]\n${content}` };
    }
    return message;
  });
}

export function estimateTokens(chars: number) {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

function size(message: ChatCompletionMessageParam) {
  return JSON.stringify(message).length;
}

function cut(message: ChatCompletionMessageParam, keep: number, suffix: string): ChatCompletionMessageParam {
  const content = typeof message.content === "string" ? message.content : JSON.stringify(message.content ?? "");
  if (content.length <= keep + suffix.length) return message;
  return { ...message, content: content.slice(0, keep) + suffix } as ChatCompletionMessageParam;
}

/**
 * The messages to send, fitted to `budgetTokens` together with `fixedChars` (the tool
 * declarations, which travel in every request). `budgetTokens` null = no limit.
 */
export function fitToBudget(
  messages: ChatCompletionMessageParam[],
  budgetTokens: number | null,
  fixedChars = 0,
): BudgetResult {
  const total = (list: ChatCompletionMessageParam[]) => list.reduce((sum, message) => sum + size(message), fixedChars);
  const before = estimateTokens(total(messages));
  const unchanged = { messages, before, after: before, shortened: 0, dropped: 0 };
  if (budgetTokens === null || before <= budgetTokens) return unchanged;

  const budgetChars = budgetTokens * CHARS_PER_TOKEN;
  const out = [...messages];
  let shortened = 0;

  // Results after the last assistant message are the ones the model hasn't seen yet.
  const lastAssistant = out.findLastIndex((message) => message.role === "assistant");
  const unread = new Set(out.flatMap((message, index) => (message.role === "tool" && index > lastAssistant ? [index] : [])));

  // 1. Already-read results, oldest first.
  for (let index = 0; index < out.length && total(out) > budgetChars; index++) {
    if (out[index].role !== "tool" || unread.has(index)) continue;
    const next = cut(out[index], READ_EXCERPT_CHARS, SHORTENED);
    if (next !== out[index]) {
      out[index] = next;
      shortened++;
    }
  }

  // 2. Unread results share what is left.
  if (total(out) > budgetChars && unread.size > 0) {
    const others = total(out) - [...unread].reduce((sum, index) => sum + size(out[index]), 0);
    const each = Math.max(MIN_UNREAD_CHARS, Math.floor((budgetChars - others) / unread.size) - 200);
    for (const index of unread) {
      const next = cut(out[index], each, CUT);
      if (next !== out[index]) {
        out[index] = next;
        shortened++;
      }
    }
  }

  // 3. The oldest exchanges go, a user message and everything up to the next one, keeping
  //    the system prompt and the last user message (and everything after it).
  let dropped = 0;
  const lastUser = out.findLastIndex((message) => message.role === "user");
  let firstKept = out[0]?.role === "system" ? 1 : 0;
  while (total(out) > budgetChars) {
    const start = firstKept;
    let end = start + 1;
    while (end < out.length && out[end].role !== "user") end++;
    // Never reach the last user message: what is left is the current turn itself.
    if (end > lastUser - dropped || start >= out.length) break;
    const removed = out.splice(start, end - start).length;
    dropped += removed;
    firstKept = start;
  }

  return { messages: out, before, after: estimateTokens(total(out)), shortened, dropped };
}
