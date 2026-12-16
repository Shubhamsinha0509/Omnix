# Risks and technical debt (audit, 8 December 2026)

Companion to [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md) and
[ARCHITECTURE_RECOMMENDATIONS.md](ARCHITECTURE_RECOMMENDATIONS.md).

Each item is marked **CONFIRMED** (I read the code that causes it) or **POTENTIAL** (it
depends on behaviour I could not execute, such as a live provider or production load).

Severity is about impact on a multi-tenant SaaS with paying users, not on the current
single-developer deployment.

---

## Summary

| ID | Risk | Type | Severity | Status |
|---|---|---|---|---|
| R-01 | Sandbox has unrestricted outbound internet | Security / abuse | **Critical** | **FIXED** (D70) |
| R-02 | Sandbox accepts unauthenticated inbound traffic | Security | **Critical** | **FIXED** (D70) |
| R-03 | `MOCK_CURRENT_PLAN_ID` wired into live enforcement | Architecture / commercial | **Critical** | **FIXED** |
| R-04 | Module-level mutable state shared across tenants | Architecture | High | CONFIRMED |
| R-05 | `approvals.resume` holds private content with no sweep | Privacy | High | CONFIRMED |
| R-06 | Token budget enforced pre-flight only | Cost | High | **FIXED** |
| R-07 | Every live third-party path is unverified | Reliability | **Critical** | CONFIRMED (by absence) |
| R-08 | Single static encryption key, no rotation path | Security | High | CONFIRMED |
| R-09 | No error aggregation in production | Operability | High | CONFIRMED |
| R-10 | Tenant isolation is application-level only | Security | High | CONFIRMED |
| R-11 | No sandbox resource quotas | Cost / reliability | Medium | CONFIRMED |
| R-12 | Session identity keyed on email | Data integrity | Medium | CONFIRMED |
| R-13 | Shared files stored as Postgres `bytea` | Scalability | Medium | CONFIRMED |
| R-14 | Polling-based "real-time" | Scalability | Medium | CONFIRMED |
| R-15 | 24-hour approval holds a task's concurrency slot | Reliability | Medium | CONFIRMED |
| R-16 | No per-provider rate limiting on shared OAuth clients | Reliability | Medium | CONFIRMED |
| R-17 | Scheduler failure is silent | Operability | Medium | CONFIRMED |
| R-18 | 5-minute scheduler granularity | Product | Low | CONFIRMED |
| R-19 | Google OAuth verification not started | Compliance / launch | High | CONFIRMED |
| R-20 | No automated test framework | Quality | Medium | CONFIRMED |
| R-21 | Fire-and-forget step logging can lose audit rows | Audit integrity | Medium | CONFIRMED |
| R-22 | `vm_usage.agent_id` is not a foreign key | Data integrity | Low | CONFIRMED |
| R-23 | Serial integer user ids | Security (minor) | Low | CONFIRMED |
| R-24 | Google OAuth client secret surfaced into an assistant context | Operational | High | CONFIRMED |
| R-25 | Agent memory is a VM filesystem convention | Reliability | Medium | CONFIRMED |
| R-26 | Browser capability is advertised but not functional | Product honesty | Medium | CONFIRMED |
| R-27 | Database is a single point of failure for everything | Scalability | Medium | POTENTIAL |
| R-28 | No cost model behind the published prices | Commercial | High | CONFIRMED |

---

## Security risks

### R-01 — Sandbox has unrestricted outbound internet — CRITICAL, FIXED (D70)

`lib/sandbox/index.ts` calls `Sandbox.create` with `timeoutMs`, `lifecycle`, `metadata`,
`resolution` and `network` only. There is no egress allow-list anywhere in the codebase, and
`docs/08-roadmap.md` Phase 6 lists "network allow-lists" as still open.

The exfiltration guard (`lib/agent/egress.ts`) partially mitigates this: `sandbox.run_code`
always requires approval **when the agent has at least one connected account**. But
`hasPrivateAccess()` returns false for an agent with no connections, so:

- An agent with VM tools and no connected account can execute arbitrary network-capable code
  with the user's trust setting of `approval: "never"` on `sandbox.run_code`.
- That is a generic compute-and-bandwidth resource: outbound scanning, a proxy, credential
  stuffing, mining. The abuse is against third parties, billed to your E2B account, and
  attributable to your infrastructure.

This is independent of prompt injection - a user can simply ask for it.

**Fix:** deny-by-default `allowedHosts` in a `SandboxSpec`, with a small default allow-list
and an explicit per-agent opt-in for open internet. Roadmap Phase 4.

**Fixed (D70, 16 December 2026):** an E2B allow-list by default (`lib/sandbox/network.ts`), a
per-agent **Open internet** switch that makes every program ask first, and private ranges
always refused. Checked live.

### R-02 — Sandbox accepts unauthenticated inbound traffic — CRITICAL, FIXED (D70)

`network: { allowPublicTraffic: true }` in `lib/sandbox/index.ts`. The comment explains why:
the live screen is an iframe, and a browser cannot attach E2B's traffic-token header to one
(decision D51). The stated mitigation is that the screen itself needs a fresh password on
every open.

The consequence remains that **any port the agent's code opens inside the VM is reachable
from the internet without an Omnix session**. An agent that runs `python3 -m http.server`
over `/home/user` exposes that directory publicly, and `/home/user` is exactly where task
memory, downloaded data and generated reports live.

**Fix:** proxy the screen through an authenticated Omnix route (short-lived signed URL, then
a server-side relay) and set `allowPublicTraffic: false`. Roadmap Phase 4.

**Fixed differently (D70, 16 December 2026):** a relay isn't possible on Vercel (no
WebSockets), so the VM keeps public URLs but an iptables chain inside it drops inbound
traffic except the screen (6080) and envd (49983), and the agent's user loses sudo so code
can't undo it. Checked live: a server on port 8000 is unreachable from outside.

### R-08 — Single static encryption key, no rotation path — High, CONFIRMED

`lib/crypto.ts` reads `TOKEN_ENCRYPTION_KEY` once and caches it. The ciphertext carries a
`v1:` version prefix, so the design anticipated rotation, but no second key is ever read and
there is no re-encryption script.

A suspected key compromise today means every user must reconnect every account - or you
accept a compromised key in production.

**Fix:** read `TOKEN_ENCRYPTION_KEY_PREVIOUS` on decrypt only, plus a one-off re-encryption
script. Roadmap Phase 10.

### R-10 — Tenant isolation is application-level only — High, CONFIRMED

Every user-owned query I read carries `eq(table.userId, userId)`, and `getOwnedAgent()` is
used consistently as the single gate. `verify:data` asserts another user's data never appears
in an export. The discipline is good.

But there is no Postgres RLS, so the isolation guarantee is "we remembered the `WHERE`
clause in all ~80 query sites". One omission in a future feature is a cross-tenant data leak
with nothing behind it. The risk grows with every new module (memory, billing, audit each
add query sites).

**Fix:** enable RLS on the user-owned tables. Roadmap Phase 10.

### R-23 — Serial integer user ids — Low, CONFIRMED

`users.id` is `serial`. It is never exposed in a URL (agents and conversations use UUIDs),
so this is not currently an enumeration vector - but it leaks total user count via any
future surface that echoes it, and it makes `rate_limits` keys (`name:userId:window`)
guessable. Low priority; worth noting before any public API.

### R-24 — Google OAuth client secret surfaced into an assistant context — High, CONFIRMED (operational)

During this session, a line from the local `C:\Projects\Omnix\Omnix\.env` containing a
Google OAuth client secret (`GOCSPX-…`) was included as editor context.

The repository itself is clean: `.gitignore` covers `.env`, `git ls-files` lists only
`.env.example`, and `git log --all -- .env` is empty. **Nothing needs fixing in the code.**

Recommended anyway, as hygiene: rotate the client secret in Google Cloud Console, and for
deployment keep `GOOGLE_CLIENT_SECRET` in the host's environment store rather than a file on
disk. Treat any secret that enters a chat transcript as rotated-on-principle.

---

## Architectural problems

### R-03 — `MOCK_CURRENT_PLAN_ID` wired into live enforcement — CRITICAL, FIXED

> **Fixed.** A plan now comes from a `subscriptions` row through `planFor()` in
> `lib/billing`, and an ESLint rule stops `lib/` importing mock data again. The screens
> that show an allowance read the same function, so a meter and a limit cannot disagree.
> The original finding is kept below as the record of why.

`lib/mock-data.ts` exports a hard-coded `MOCK_CURRENT_PLAN_ID: PlanId = "free"`. Its own
header says "Nothing in this file is read by the agent runner or the API". That is no longer
true:

- `lib/token-budget.ts` imports it and uses
  `getPlan(MOCK_CURRENT_PLAN_ID).allowances.tokensPerMonth` as the live monthly limit.
- `lib/vm-usage.ts` imports it in `vmAllowanceSeconds(_userId)`, which ignores its own
  `userId` argument entirely.

So the enforcement machinery - which is otherwise excellent - caps **every** user at Free
allowances, permanently, with no override. This is simultaneously:

- a **commercial blocker**: a paying customer cannot be given more, so nothing can be sold;
- an **architectural smell**: a file explicitly labelled as mock data is a load-bearing part
  of two cost-control paths.

**Fix:** a `subscriptions` table and a `planFor(userId)` function; plus an ESLint rule
banning `@/lib/mock-data` imports outside `app/**` so it cannot recur. Roadmap Phase 1.

### R-04 — Module-level mutable state shared across tenants — High, CONFIRMED

Two pieces of process-global mutable state:

- `lib/agent/runner.ts`: `let nativeToolsBlocked = false`, set when a provider refuses a
  native server tool with 400/403/404. The comment says "Module-level on purpose: a
  capability refusal teaches every later run on this instance."
- `lib/ai.ts`: `let mainModelRestsUntil = 0`, set when the main model hits its daily limit.

Both are reasonable per-instance caches and both are explicitly reasoned about. The problem
is that on a serverless platform they are **per-instance and cross-tenant**: user A's
rate-limit response silently changes user B's agent behaviour, with no record of why, and the
state resets unpredictably as instances cycle. Debugging "why did search stop working for
one user for twenty minutes" is near-impossible.

**Fix:** a `provider_state` table (or short-TTL rows in the existing `rate_limits` table)
keyed by provider and model. Roadmap Phase 1.

### R-21 — Fire-and-forget step logging can lose audit rows — Medium, CONFIRMED

`stepLogger()` in `lib/agent/runner.ts` deliberately does not await step writes during chat
turns (each is a ~0.6 s round trip, several times per answer). Failures are caught, logged to
`console.error`, added to a `lost` set, and `flush()` is awaited before the run is finalised.
`log.saved()` correctly returns null for a lost step so an approval never points at a row
that does not exist.

The handling is careful, but the outcome is that `run_steps` - described in `db/schema.ts` as
"the audit log" - is best-effort for chat runs. A database blip produces a run whose timeline
has holes, and the only trace is a `console.error` that (per R-09) nobody is watching.

**Fix:** low priority on its own, but once Sentry exists (Phase 1), route `failed()` through
it so lost audit rows are at least visible.

### R-25 — Agent memory is a VM filesystem convention — Medium, CONFIRMED

The only cross-run memory an agent has is files under `/home/user`, with the behaviour taught
entirely by prompt text in `vmRules()` (`lib/ai.ts`): read what you saved last time, report
only what is new, update the memory only after delivery.

It is genuinely clever, and the "update only after delivery" instruction shows real care. But
it is a **convention a language model is asked to follow**, not an invariant. Failure modes:
the model forgets to read the folder and re-reports old items; it marks work done that was
never delivered; the VM is lost on E2B's side (R-02/snapshot gap) and the memory goes with it,
with no recovery path. There is no schema, no query, no audit and no UI.

**Fix:** `agent_memories` as a first-class store. Roadmap Phase 6.

### R-26 — Browser capability is advertised but not functional — Medium, CONFIRMED

The landing page and `TOOL_SUMMARIES` present browsing as a capability
("Open pages in the VM's browser, on the live screen"), and `docs/06-virtual-machines.md`
positions browser use as a Phase 6 deliverable. What exists is `sandbox.open_browser`, which
opens a URL. There is **no** click, type, screenshot-to-model or DOM extraction.

So the agent can display a page to the human but cannot act on it or read it any better than
`web.fetch` already does - which means the main justification for an isolated VM (browser
automation) is not yet realised.

**Fix:** Roadmap Phase 5. Until then, avoid marketing copy that implies browser automation.

---

## Reliability issues

### R-07 — Every live third-party path is unverified — CRITICAL, CONFIRMED (by absence)

Not a code defect; a confidence defect, and the biggest risk in the project. Per
`docs/08-roadmap.md`, none of the following has ever executed successfully against the real
service:

- A Gmail OAuth code exchange, token refresh, real MIME parsing, search/read/draft/send.
- An MCP consent screen, code exchange, `tools/list`, `tools/call`, token refresh (Notion,
  Jira). Discovery and dynamic registration **were** confirmed live on 2026-11-22; everything
  after the auth wall was not.
- An approval answered inside a background run.
- Resend email delivery (only the fallback-to-inbox path is proven).
- An Inngest step retry.
- Slack anything (structurally blocked, D48).

The code type-checks and the pure logic is well covered by the `verify:*` scripts. But the
product's entire value proposition runs through these paths, and the probability that all of
them work first time is low - OAuth and MIME parsing in particular almost never do.

**Fix:** Roadmap Phase 2, before any new feature work. Then capture fixtures so the paths
stay verified.

### R-15 — A 24-hour approval holds a task's concurrency slot — Medium, CONFIRMED

`runTask` uses `concurrency: { key: "event.data.taskId", limit: 1 }`, and a parked run waits
up to 24 hours. The comment acknowledges this: "a run parked on a 24-hour approval holds its
task's queue until it is answered or expires."

Consequence: one unanswered approval card silently skips the next day's run of a daily task.
The user is notified about the approval, but not that the following run was skipped by it.

**Fix:** either notify when a queued run is skipped because of a parked predecessor, or
shorten the approval window for scheduled tasks, or (better) allow the next scheduled run to
proceed while the previous one waits, since a task that reads an inbox is usually idempotent
enough. Needs a product decision, not just code.

### R-17 — Scheduler failure is silent — Medium, CONFIRMED

If `task-scheduler` stops ticking - a bad deploy, Inngest misconfiguration, an expired
signing key - nothing notices. `/api/inngest` logs a config problem to `console.error` at
module load and then returns 503, which (per R-09) nobody sees. Every user's scheduled tasks
simply stop running, and the UI shows nothing wrong.

**Fix:** a heartbeat row written by each scheduler tick, and an alert when the newest
heartbeat is older than ~20 minutes. Roadmap Phase 10.

### R-16 — No per-provider rate limiting on shared OAuth clients — Medium, CONFIRMED

`mcp_clients` stores **one** OAuth client registration per issuer, shared by every user
(correctly - that is what the spec requires). `lib/rate-limit.ts` limits per user and per
action, but nothing limits calls per provider.

So N users' agents all call Notion through the same `client_id`. Once that client is
rate-limited or flagged by Notion, **every** Omnix user loses Notion at once. There is no
backoff, no queue and no circuit breaker.

**Fix:** provider-scoped limits in `callTool()`. Roadmap Phase 3.

### R-09 — No error aggregation in production — High, CONFIRMED

48 `console.error` / `console.warn` call sites across `lib/` and `app/`, no Sentry, no
OpenTelemetry, no alerting. On Vercel these are log lines with no retention guarantee and no
one watching.

Every risk above that says "nobody sees this" compounds here. This is the cheapest
high-value fix in the whole audit.

**Fix:** Roadmap Phase 1.

### R-27 — Postgres is a single point of failure for everything — Medium, POTENTIAL

Sessions aside (JWT), Postgres carries: application data, the audit log, rate-limit counters,
OAuth flow state, the MCP tool cache, VM state, and shared file **contents**. There is no
cache tier and no read replica.

Under load the hot paths are: `rateLimit()` (one upsert per request), `logStep()` (several
writes per agent turn), and `tokenBudget()` (two aggregate queries per message, one of which
scans every run in the last 24 hours and returns a row per run). With a Neon connection on
another continent (the comment in `lib/auth.ts` notes this is "a noticeable part of every page
load"), latency is already a known factor.

Marked POTENTIAL because I could not load-test it. It will not matter at ten users; it will
matter well before a thousand.

**Fix:** index review and a load check (Phase 10); Redis only if SSE fan-out needs it anyway.

---

## Cost and commercial risks

### R-06 — Token budget enforced pre-flight only — High, FIXED

> **Fixed.** A run now carries the user's remaining allowance as its own ceiling and stops
> when it crosses it, with a reserve kept back so it can still answer. Overshoot is bounded
> to the turn that crossed the line. The original finding is kept below as the record of why.

`tokenBudget()` is checked before a chat message and before a background run. `runs.input_tokens`
and `output_tokens` are written when the run **finishes** - a trade-off the file's own comment
explains and accepts ("the run that crosses a limit is allowed to finish").

The gap is that the run's own bound is iterations, not tokens: 25 background iterations, each
resending the full conversation, with 30 tool calls whose results can be 20,000 characters
each. A single run can therefore consume far more than a Free plan's entire 100,000 monthly
tokens, and only the *next* run is refused.

The daily per-user ceiling (`AI_DAILY_TOKENS_PER_USER`, default 30,000) limits the blast
radius, but it is also pre-flight only, and `AI_UNLIMITED_USERS` bypasses both.

**Fix:** thread the already-accumulated `inputTokens`/`outputTokens` into the loop condition
and stop the run when it crosses the remaining allowance. Roadmap Phase 1.

### R-11 — No sandbox resource quotas — Medium, CONFIRMED

`Sandbox.create` sets no CPU, memory or disk limit. Cost is bounded only by time (10-minute
idle pause, shortened to the remaining monthly allowance - which is well done). But a single
`run_code` call can fill the disk or thrash memory for the full 90-second window, and
`sandbox.write_file` has no aggregate disk cap.

**Fix:** quotas in `SandboxSpec`. Roadmap Phase 4.

### R-28 — No cost model behind the published prices — High, CONFIRMED

`lib/pricing.ts` publishes $19 and $49 tiers on the landing page, and its own header says the
numbers "still have to be checked against what they cost us (E2B's per-second VM price, the
model's token price) before they are real."

There is no unit-cost table anywhere, and no `cost` field on `runs`. So:

- Gross margin per plan is unknown. The Power plan includes 100 hours of VM time per month;
  at E2B's published rates that alone can exceed $49.
- Usage-based pricing (the stated target model) cannot be implemented without it.
- An agent run's cost cannot be shown to the user, which the target architecture asks for.

**Fix:** `lib/pricing/costs.ts` plus `runs.cost_cents`, before billing. Roadmap Phase 8/9.

---

## Privacy and compliance

### R-05 — `approvals.resume` holds private content with no sweep — High, CONFIRMED

A chat turn that pauses for approval stores the **entire** model conversation in
`approvals.resume` (jsonb) - including tool results, which can be full email bodies, Notion
page contents or fetched web pages. The schema comment is explicit and the design is
justified (a chat turn is one HTTP request and cannot sit waiting, D35).

It is cleared on decision (`clearResume`) and by `expireOverdue()`. The problem is **when
those run**:

- `expireOverdue(userId)` is called from only three places: `lib/agent/approvals.ts` (when
  pending approvals are listed, i.e. when the user opens the Inbox) and twice inside
  `lib/inngest/tasks.ts` for background runs.
- The nightly `retentionSweep` covers `run_steps.payload`, notifications, shared files and
  rate limits. It does **not** touch `approvals`.

So a chat approval that the user never decides and never revisits keeps a full copy of
private content indefinitely, outside the 30-day retention policy that `docs/07-security.md`
promises. Expired rows are also never deleted.

**Fix:** add an `expire-approvals` step to `retentionSweep` calling a global `expireOverdue()`,
and delete expired rows past a window. Roadmap Phase 3.3 / Phase 10.

### R-19 — Google OAuth verification not started — High, CONFIRMED

Gmail read and send are **restricted scopes**. `docs/07-security.md` states the requirement
plainly: consent-screen verification plus an annual third-party CASA security assessment,
and until then Gmail works only for up to 100 manually added test users. The roadmap item
"Start reading Google's verification requirements" is unticked.

This is a hard launch gate with a weeks-to-months lead time and real cost, and it also
depends on R-20 (privacy policy, terms, domain ownership). It should be started now, in
parallel with engineering, not discovered later.

### R-12 — Session identity keyed on email — Medium, CONFIRMED

`getCurrentUser()` in `lib/auth.ts` resolves `session.user.email` to a `users` row, and the
`signIn` callback upserts on `users.email`. There is no stored provider subject.

Consequences:

- A user who changes their GitHub or Google account email becomes a **new, empty account**,
  silently losing every agent, task and connection.
- Two different identity providers with the same email address collapse into one account
  (arguably desirable, but it is an implicit trust decision, not a chosen one).
- An identity provider that permits an unverified email change is a potential account-takeover
  path. Both GitHub and Google verify, so this is POTENTIAL in practice - but it is only safe
  because of the providers' behaviour, not because of anything in this code.

**Fix:** store `(provider, provider_account_id)` and resolve by that. Roadmap Phase 10.

---

## Scalability concerns

### R-13 — Shared files stored as Postgres `bytea` — Medium, CONFIRMED

`shared_files.data` is `bytea`, with the schema comment "Kept in the database because they
are small (capped in `lib/files.ts`) and there is no other storage". It is the pragmatic
choice for one developer, and it is honestly labelled.

It does not survive growth: row size bloats the table, `SELECT *` becomes expensive, Neon
charges for storage and egress, and `app/api/files/[id]/route.ts` streams bytes through the
application server rather than from a CDN.

**Fix:** object storage with a `storage_key` column. Roadmap Phase 10.

### R-14 — Polling-based "real-time" — Medium, CONFIRMED

`AutoRefresh` calls `router.refresh()` every 3 seconds. Each refresh re-executes the page's
React Server Component tree, which for `app/workspace/agent/[id]/page.tsx` means five
parallel database queries plus a `getSandbox()` call that may reach E2B.

Per watching tab, that is ~20 full page renders per minute. With 100 concurrent users
watching runs, the polling load alone exceeds the actual agent workload, and the E2B calls
inside `getSandbox()` are rate-limitable.

**Fix:** SSE (Roadmap Phase 8). Interim: adaptive intervals - 3 s while `running`, 15 s while
`waiting_approval`, stop when terminal. Ten lines.

### R-18 — 5-minute scheduler granularity — Low, CONFIRMED

`task-scheduler` ticks every 5 minutes (decision D62, to stay inside Inngest's free plan of
50,000 executions/month - a minute cron would be ~43,000 before any task ran). A task
scheduled for 09:07 runs up to 4 minutes late. The task form only offers times 15 minutes
apart, so this is currently invisible, but it constrains the product (no "every minute"
monitoring) and should be revisited on a paid Inngest plan.

---

## Quality and process debt

### R-20 — No automated test framework — Medium, CONFIRMED

No vitest, no jest, no test runner. Instead, 13 bespoke scripts in `scripts/` totalling
~2,100 lines with real assertions and a `check()` counter, nine of which run in CI (lint,
typecheck, build, and migrations against a fresh Postgres 17 all pass; `tsc --noEmit` exits 0,
verified during this audit).

The scripts are better than no testing and genuinely thorough in places (44 cron cases, 98
MCP checks, 31 task-query checks). But they cannot be run selectively, do not fail fast, give
no coverage signal, and mix pure-logic assertions with live-network checks behind a `--live`
flag. There is also no end-to-end test of the primary user journey.

**Fix:** add vitest beside the scripts for pure logic; keep the scripts for DB and `--live`
integration. Roadmap Phase 1.

### R-22 — `vm_usage.agent_id` is not a foreign key — Low, CONFIRMED

Deliberate, and documented: "The agent may be deleted later; the usage still counts." The
cost is that `vm_usage` accumulates rows pointing at nothing, no retention sweep covers it,
and the usage page cannot name a deleted agent. Low impact; worth a retention policy once
billing exists, since this table is a billing input.

### Documentation debt

Minor, and worth noting only because the rest of the documentation is unusually good:

- `.env.example` documents 20 variables; code reads at least 10 more (`AI_PROVIDER`,
  `AI_FALLBACK_MODEL`, `AI_REQUEST_TOKENS`, `AI_REASONING_EFFORT`, `AI_CHAT_WEB_LOOKUPS`,
  `AI_DAILY_TOKENS_PER_USER`, `AI_UNLIMITED_USERS`, `AI_BASE_URL`, `OPENROUTER_API_KEY`,
  `OPENROUTER_MODEL`, `INNGEST_DEV`). A deployer following `.env.example` cannot configure
  the fallback model or the daily token cap.
- `lib/mock-data.ts`'s header claim that "Nothing in this file is read by the agent runner or
  the API" is false (see R-03) and should be corrected or made true.
- `lib/tools/types.ts` still refers to "Phase 3" and "Phase 5" in comments for things now
  built; harmless, but it makes the code read as less finished than it is.
- `docs/13-deploy.md` is currently modified in the working tree (uncommitted at audit time).

---

## What is genuinely well engineered

Listed deliberately: an audit that only enumerates problems gives a false picture of this
codebase, and these are the parts that should be protected from well-meaning refactors.

- **The `Durability` abstraction** (`lib/agent/durability.ts`) - one agent loop serving an
  interactive request and a durable multi-hour workflow, with the difference injected rather
  than branched. The best decision in the repository.
- **The two-path tool model** (`runsIn: "server" | "sandbox"`) - the target architecture's
  stated principle, encoded in the type system rather than in a convention.
- **Claim-based concurrency** - conversations (`busy_until`), tasks (`next_run_at` advanced
  under a claim), VMs (in-between statuses with conditional updates and stale-claim takeover),
  approvals (claim-once decisions). Every one is a single conditional `UPDATE`, so two
  requests cannot both win. This is the correct pattern and it is applied uniformly.
- **The approval model** - the *stored* payload runs, re-validated at decision time, never a
  freshly generated call. The reasoning in the schema comment ("which an injected instruction
  could have changed between the card being shown and the click") shows the threat model was
  actually thought through.
- **The exfiltration guard** (`lib/agent/egress.ts`) - decided per agent rather than per run,
  because private data can resurface later from VM files or chat history. Most products ship
  without this.
- **MCP trust boundary** - a hand-reviewed `readOnlyTools` list per server, deliberately
  ignoring the server's own `readOnlyHint`, with Slack's list left empty so every Slack tool
  would ask. Choosing to be wrong in the safe direction is the right instinct.
- **Credential handling** - AAD-bound AES-256-GCM, per-call decryption, a `ToolAuth` handle
  instead of a token, nothing from `process.env` entering a VM, redaction on every logged
  payload, and an automated check that tokens never appear in an export.
- **VM time enforcement** - the plan's remaining allowance is passed to E2B as the sandbox's
  own `timeoutMs`, so a VM *physically cannot* outrun the plan even if every application-level
  check fails. Defence in depth, correctly done.
- **The cron engine** - timezone-aware, DST-correct, with both New York DST edges and
  half-hour/45-minute zones covered by 44 recorded cases.
- **The commenting discipline** - comments explain *why*, name the decision ids, and record
  what was measured ("the first turn went from 149 output tokens in 0.95 s to 60 in 0.65 s").
- **Honest self-reporting** - `docs/08-roadmap.md` has a "What is verified, and what isn't"
  section per phase that states the unproven paths plainly. That honesty is what made this
  audit possible, and it is rarer than any of the code above.
