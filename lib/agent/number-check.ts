/**
 * The number check (D67): which numbers in an agent's reply didn't come from anything it
 * actually saw.
 *
 * A data agent is told to calculate in code, and mostly does, but gpt-oss also adds
 * figures of its own beside the computed ones ("Thursday dinner ≈ 14.7%" when the data
 * says 15.97%). A prompt rule didn't stop it, so after a run that ran code, every number
 * in the reply is looked for in what the run had in front of it: the programs' output,
 * the other tool results, and the conversation. One that appears nowhere is flagged to
 * the user. No model call: it is plain text matching, so it costs nothing and can't itself
 * make things up.
 *
 * It errs towards silence. Small whole numbers (list items, "3 findings") and years are
 * never flagged, and a rounded figure matches the value it rounds (18.9 ↔ 18.876, 1,200 ↔
 * 1,187, 18.9% ↔ 0.189). What it can't see is a number that was worked out correctly from
 * printed ones (a difference of two printed values): that is flagged, which is fair, since
 * the agent was asked to calculate in code.
 */

type Found = { raw: string; value: number; decimals: number; trailingZeros: number };

/** Links, URLs and code carry ids, versions and paths, not claims. */
function prose(reply: string) {
  return reply
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/\]\([^)]*\)/g, "]")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*\d+[.)]\s/gm, " "); // "1. " list markers
}

/** A number as written: "1,200", "-0.25", "18.9", with "%" or "s" (1990s) allowed after it. */
const NUMBER = /(?<![\w.,/-])([-−]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?![\d.]?\d)(?![A-Za-rt-z_])/g;

export function numbersInReply(reply: string): Found[] {
  const found: Found[] = [];
  const text = prose(reply);
  for (const match of text.matchAll(NUMBER)) {
    const [, sign, whole, fraction = ""] = match;
    const digits = whole.replace(/,/g, "");
    const value = Number(`${sign ? "-" : ""}${digits}${fraction ? `.${fraction}` : ""}`);
    if (!Number.isFinite(value)) continue;
    const integer = !fraction;
    // Not claims worth checking: counts and ranks, and years.
    if (integer && Math.abs(value) <= 10) continue;
    if (integer && value >= 1800 && value <= 2100) continue;
    found.push({
      raw: match[0].trim() + (/^\s?%/.test(text.slice((match.index ?? 0) + match[0].length)) ? "%" : ""),
      value,
      decimals: fraction.length,
      trailingZeros: integer ? (digits.match(/0+$/)?.[0].length ?? 0) : 0,
    });
  }
  return found;
}

/** Every number in the material, loosely: inside JSON, words and paths alike. */
export function numbersInSources(sources: string[]): number[] {
  const values = new Set<number>();
  for (const text of sources) {
    for (const match of text.replace(/(\d),(?=\d{3}\b)/g, "$1").matchAll(/-?\d+(?:\.\d+)?(?:e-?\d+)?/gi)) {
      const value = Number(match[0]);
      if (Number.isFinite(value)) values.add(value);
    }
  }
  return [...values];
}

/** Does `seen` (or seen × 100, a share shown as a percentage) round to what was written? */
function matches(written: Found, seen: number) {
  const tolerance =
    written.decimals > 0 ? 0.5 * 10 ** -written.decimals : 0.5 * 10 ** written.trailingZeros;
  const close = (candidate: number) => Math.abs(candidate - written.value) <= tolerance + 1e-9;
  return close(seen) || close(seen * 100) || close(-seen);
}

/**
 * The numbers in `reply` that appear nowhere in `sources`, as written, each once.
 * Empty when everything checks out (or there was nothing to check).
 */
export function uncheckedNumbers(reply: string, sources: string[]): { checked: number; unchecked: string[] } {
  const written = numbersInReply(reply);
  if (written.length === 0) return { checked: 0, unchecked: [] };
  const seen = numbersInSources(sources);
  const unchecked = new Set<string>();
  for (const number of written) {
    if (!seen.some((value) => matches(number, value))) unchecked.add(number.raw);
  }
  return { checked: written.length, unchecked: [...unchecked] };
}
