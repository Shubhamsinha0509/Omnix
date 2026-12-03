/**
 * The number check (D67): numbers in a reply that the run never saw are flagged, rounded
 * ones are not. Pure text matching: no database, no model.
 *
 *   npm run verify:numbers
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

async function main() {
  const { uncheckedNumbers, numbersInReply } = await import("@/lib/agent/number-check");
  const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

  console.log("\n== Today's Analyst runs (real replies and outputs)");
  const tipsOut = '{"stdout":"Best day-time: Fri Lunch avg tip%: 18.876488829484337\\nsaved /home/user/output/tip_pct_by_day_time.png\\n","seconds":7.5,"exitCode":0}';
  const tipsReply =
    "1. Friday Lunch yields the largest tip‑percentage (≈ 18.9 % of the total bill).\n" +
    "2. All other day‑time groups have lower average tip percentages (e.g., Thursday Dinner ≈ 14.7 %).\n" +
    "[tip_pct_by_day_time.png](/api/files/fbb78761-1536-4f3e-ab04-4cce242e7874)";
  const tips = uncheckedNumbers(tipsReply, [tipsOut]);
  check("the invented 14.7% is flagged, the computed 18.9% is not", same(tips.unchecked, ["14.7%"]), tips);

  const tempOut = '{"stdout":"fastest_decade: 2020.0 rate: 0.2517830769230769\\n","exitCode":0}';
  const tempReply =
    "1. The decade with the fastest warming is the **2020s**, about **0.25 °C** above the previous decade.\n" +
    "2. The mean annual temperature climbed from roughly 13.6 °C in the early 1900s to over 14.8 °C in recent years.";
  const temp = uncheckedNumbers(tempReply, [tempOut]);
  check("13.6 and 14.8 (not in the output) are flagged; 0.25, 2020s, 1900s are not", same(temp.unchecked, ["13.6", "14.8"]), temp);

  console.log("\n== Rounding and forms");
  check("1,200 matches 1187 (rounded to hundreds)", uncheckedNumbers("About 1,200 rows.", ["rows=1187"]).unchecked.length === 0);
  check("…but 1,300 doesn't", same(uncheckedNumbers("About 1,300 rows.", ["rows=1187"]).unchecked, ["1,300"]));
  check("18.9% matches a share of 0.18876", uncheckedNumbers("Tips are 18.9% of the bill.", ["0.18876"]).unchecked.length === 0);
  check("negative numbers: -0.43 matches -0.4265", uncheckedNumbers("It started at -0.43.", ["GCAG,1850,-0.4265"]).unchecked.length === 0);
  check("numbers with thousands separators in the output", uncheckedNumbers("Total 12,345.", ['{"stdout":"total 12,345"}']).unchecked.length === 0);
  check("exact decimals must agree: 0.26 isn't 0.2517", same(uncheckedNumbers("A rise of 0.26.", ["0.2517"]).unchecked, ["0.26"]));

  console.log("\n== Not claims");
  check("list markers, small counts and years are skipped", numbersInReply("1. Three findings\n2. In 2024 there were 7 groups").length === 0);
  check("numbers inside links, URLs and code are skipped", numbersInReply("See [v16](https://x.dev/16.4) and `run-4cf0b7b1.py`").length === 0);
  check("words with digits (gpt-4, x86, 10x) are skipped", numbersInReply("gpt-4 on x86 is 10x faster").length === 0);
  check("a reply with no numbers checks nothing", uncheckedNumbers("All done.", []).checked === 0);
  check("each unchecked number is listed once", same(uncheckedNumbers("42.5 and again 42.5", []).unchecked, ["42.5"]));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
