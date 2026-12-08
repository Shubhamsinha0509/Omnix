import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "design/**"]),
  {
    // Mock data belongs in the screens that draw it. `lib/` is where limits are enforced,
    // and a stand-in imported into one of those is a real rule decided by a placeholder:
    // `MOCK_CURRENT_PLAN_ID` sat inside the token and VM checks and pinned every user to
    // the Free allowance. A plan now comes from `subscriptions` (lib/billing).
    files: ["lib/**/*.ts", "lib/**/*.tsx", "db/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/lib/mock-data", "**/mock-data"],
              message:
                "lib/ must not read mock data: a placeholder here becomes real behaviour. Read the database instead (e.g. planFor in lib/billing), and keep the mock in the screen that draws it.",
            },
          ],
        },
      ],
    },
  },
]);
