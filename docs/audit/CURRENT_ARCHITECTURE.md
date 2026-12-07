# Current architecture (audit, 8 December 2026)

What the Omnix repository **actually** contains, read from the code rather than from
`docs/README.md` or the roadmap. Every claim here is anchored to a file path. Companion
documents: [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md),
[ARCHITECTURE_RECOMMENDATIONS.md](ARCHITECTURE_RECOMMENDATIONS.md),
[IMPLEMENTATION_ROADMAP.md](IMPLEMENTATION_ROADMAP.md),
[RISKS_AND_TECHNICAL_DEBT.md](RISKS_AND_TECHNICAL_DEBT.md).

## 1. One sentence

Omnix is a **single-process modular monolith**: one Next.js 16 App Router application that
serves the marketing site, the authenticated workspace UI, the REST/streaming API, the
agent orchestration loop and the Inngest background workers from the same deployment,
against one Postgres database.

There are no microservices, no separate backend process, no message broker of its own and
no cache tier.

## 2. Actual technology stack

Read from `package.json` and confirmed in use by import sites.

| Layer | Technology | Version | Where |
|---|---|---|---|
| Framework | Next.js App Router | `^16.2.6` | `app/`, `next.config.ts` |
| Language | TypeScript (strict) | `^5.6.3` | `tsconfig.json` |
| UI runtime | React | `^19.2.6` | — |
| Styling | Tailwind CSS v4 + `tw-animate-css` | `^4.0.0` | `postcss.config.mjs` |
| Components | shadcn/ui on `@base-ui/react` | `^1.7.0` | `components/ui/` (72 files), `components.json` |
| Charts | Recharts | `^3.8.0` | `components/ui/chart.tsx`, usage page |
| Markdown | `react-markdown` + `remark-gfm` | — | `components/custom/workspace/Markdown.tsx` |
| Syntax highlight | Shiki | `^4.6.0` | `lib/highlighter.tsx`, `hooks/use-highlighted-code.ts` |
| Auth | NextAuth v4, **JWT** sessions | `^4.24.14` | `lib/auth.ts`, `app/api/auth/[...nextauth]/route.ts` |
| ORM | Drizzle ORM + `postgres.js` | `^0.45.2` / `^3.4.5` | `db/index.ts`, `db/schema.ts` |
| Migrations | drizzle-kit `generate` + `migrate` | `^0.31.10` | `drizzle/0000_baseline.sql`, `drizzle.config.ts` |
| Database | PostgreSQL (Neon in practice) | 17 in CI | `DATABASE_URL` |
| Background work | **Inngest** (durable steps + cron) | `^3.31.0` | `lib/inngest/`, `app/api/inngest/route.ts` |
| Model client | `openai` SDK pointed at Groq / OpenRouter | `^7.60.0` | `lib/ai.ts` |
| Web search | Tavily REST | — | `lib/tools/web.ts` |
| Sandboxes | **E2B Desktop** | `^2.5.0` | `lib/sandbox/index.ts` |
| Tool protocol | MCP official client | `^2.4.0` | `lib/mcp/` |
| Email | Resend REST | — | `lib/delivery/email.ts` |
| HTTP | `undici` (custom dispatcher for the SSRF guard) | `^7.30.2` | `lib/tools/web.ts` |
| Browser automation | Playwright (devDependency) | `^1.56.1` | design-comparison scripts only, **not** in the request path |

### Deliberately absent from the stack

Verified by grep across `app/ lib/ db/ components/` (excluding `node_modules`) and by
`package.json`:

- **No NestJS / separate API server.** Route handlers plus server actions only.
- **No Prisma.** Drizzle.
- **No Redis / Upstash.** Rate limits are Postgres rows (`lib/rate-limit.ts`); the comment
  there says this is on purpose, so counters survive serverless instance churn.
- **No TanStack Query.** Data loading is React Server Components plus server actions; the
  client refreshes with `router.refresh()`.
- **No WebSockets and no SSE.** Chat uses an NDJSON `ReadableStream` response
  (`lib/agent/events.ts`); everything else polls
  (`components/custom/workspace/AutoRefresh.tsx`).
- **No vector store, no pgvector, no embeddings.** The only mention anywhere is an
  aspiration in `docs/03-data-model.md` line 103.
- **No Stripe / Razorpay / payment code of any kind.**
- **No Sentry / OpenTelemetry / Langfuse / Grafana.** Error reporting is `console.error`
  (48 call sites across `lib/` and `app/`).
- **No object storage (S3/R2).** Files an agent hands back are Postgres `bytea`
  (`shared_files.data` in `db/schema.ts`).
- **No LangGraph / LangChain / Vercel AI SDK.** The agent loop is hand-written.
- **No test framework** (no vitest/jest config). See section 8.

## 3. Module map

```
app/
  page.tsx                          Landing page (hero, how-it-works, tools, pricing)
  (auth)/sign-in, sign-up           NextAuth sign-in screens
  workspace/                        Authenticated shell (layout.tsx = sidebar + gate)
    page.tsx                        Home: greeting, composer, agents grid, recent chats
    agents/, create-agent/
    agent/[id]/                     Agent workspace: chat + config drawer + run panel
      created/, runs/, runs/[runId]/, settings/, tasks/
      tasks/actions.ts, vm/actions.ts
    inbox/                          Notifications + approval cards
    integrations/                   Connections (Gmail, MCP) + mock tiles
    marketplace/                    Templates (mock)
    usage/                          Usage meters (real) + plan/invoices (mock)
    settings/                       Profile, data export, delete account
    workspaces/                     Mock (single-user today)
  api/
    auth/[...nextauth]/             NextAuth
    agents/[id]/chat/               POST -> NDJSON stream of one agent turn
    approvals/[id]/                 POST -> decide an approval (streams, or fires an event)
    connections/gmail/{start,callback}
    connections/mcp/[server]/start, connections/mcp/callback
    files/[id]/                     Download a file an agent shared from its VM
    account/export/                 Download-my-data stream
    inngest/                        Inngest's own signed endpoint

lib/
  agent/        runner.ts (1,576 lines - THE loop), runs.ts, approvals.ts, durability.ts,
                events.ts, egress.ts, context-budget.ts, errors.ts, number-check.ts
  tools/        types.ts, registry.ts, selection.ts, schema.ts,
                time.ts, web.ts, gmail.ts, sandbox.ts
  integrations/ connections.ts (only reader/writer of tokens), access.ts (ToolAuth),
                google.ts, gmail.ts, oauth-state.ts
  mcp/          client.ts, oauth.ts, servers.ts (allow-list), store.ts, tools.ts
  inngest/      client.ts, functions.ts, tasks.ts, mcp.ts, retention.ts, stale-runs.ts,
                config.ts
  sandbox/      index.ts (597 lines - E2B lifecycle)
  schedule/     cron.ts (384 lines - timezone-aware cron, DST-correct)
  delivery/     index.ts, email.ts (Resend)
  ai.ts, auth.ts, crypto.ts, pricing.ts, usage.ts, token-budget.ts, vm-usage.ts,
  rate-limit.ts, tasks.ts, agents.ts, notifications.ts, account.ts, export.ts,
  files.ts, setup.ts, mock-data.ts

db/           index.ts, schema.ts (568 lines, 18 tables)
drizzle/      0000_baseline.sql (one baseline migration, applied 2026-11-26)
scripts/      13 bespoke verification scripts (see section 8)
docs/         01..13 numbered design docs + README
design/       reference/*.html - the UI source of truth per CLAUDE.md
```

## 4. Data model

18 tables, all in `db/schema.ts`. Every timestamp is `timestamptz` (deliberate, documented
at the top of the file).

**Ownership spine:** `users.id` (a `serial` integer) and every other table carries
`user_id` with `on delete cascade`. There is **no** organization / workspace / team /
membership table and no role column anywhere. A tenant is a single user row.

| Table | Purpose | Notes |
|---|---|---|
| `users` | account | unique on `email`; `id` is `serial` |
| `agents` | name, `instructions` (the system prompt), `avatar_seed` | per user |
| `conversations` | chat threads plus a `busy_until` lease | lease prevents concurrent turns |
| `messages` | `user` / `assistant` only | tool messages are not persisted here |
| `connections` | OAuth accounts; `kind: builtin \| mcp` | `access_token_enc`, `refresh_token_enc`, AES-256-GCM |
| `agent_tools` | per-agent grant: `enabled`, `connection_id`, `approval` | PK `(agent_id, tool)` |
| `tasks` | prompt + cron + timezone + `next_run_at` + `deliver[]` | `trigger: manual \| schedule` |
| `runs` | one agent run (chat turn or task run) | status machine, `input_tokens` / `output_tokens` |
| `run_steps` | ordered timeline: `model \| tool_call \| tool_result \| approval \| error \| check` | `payload` redacted on write |
| `approvals` | pending human action, the stored `payload`, and `resume` | 24 h `expires_at` |
| `notifications` | in-app inbox (task result / failure / approval request) | — |
| `mcp_clients` | one dynamic OAuth client registration **per issuer**, shared | secret encrypted, AAD = issuer |
| `mcp_oauth_flows` | in-flight PKCE connect flow, keyed by `state` | single-use, expiring |
| `mcp_tool_cache` | last `tools/list` per connection plus the last error | refreshed hourly |
| `sandboxes` | one row per agent: E2B id, status, `used_seconds` | claim-based state machine |
| `vm_usage` | one row per running stretch | `agent_id` deliberately **not** a FK |
| `rate_limits` | fixed-window counters, `key` as PK | Postgres instead of Redis |
| `shared_files` | files handed back from a VM, as `bytea` | size-capped in `lib/files.ts` |

## 5. Component relationships

```
Browser (RSC + client islands)
   |  server actions (agent CRUD, tasks, tools, VM controls, settings)
   |  fetch POST /api/agents/:id/chat   -> NDJSON stream
   |  fetch POST /api/approvals/:id     -> NDJSON stream or 200 {background:true}
   v
Next.js server (one process)
   |- lib/auth.ts   getCurrentUser()  -> session -> users row (cached per render)
   |- lib/agents.ts getOwnedAgent()   -> the single ownership gate
   |- lib/agent/runner.ts  runAgent() / resumeAgent()
   |     |- lib/tools/selection.ts  resolveAgentTools(agent)
   |     |     reads agent_tools JOIN connections, plus mcp_tool_cache
   |     |- lib/ai.ts getModelClient() -> Groq | OpenRouter (OpenAI wire format)
   |     |- tool execute()
   |     |     |- server tools: web.*, time.*, gmail.*  (lib/integrations/access.ts
   |     |     |     opens the connection and decrypts the token per call)
   |     |     \- sandbox tools -> lib/sandbox -> E2B API
   |     |- lib/agent/egress.ts  exfiltration guard (D54)
   |     |- lib/agent/approvals.ts  createApproval / claimApproval
   |     \- lib/agent/runs.ts  startRun / logStep(redact) / finishRun
   \- app/api/inngest  <-> Inngest Cloud (signed)
         |- task-scheduler     cron */5  claims due tasks, fans out events
         |- agent-task-run     one task run, every step durable
         |- retention-sweep    cron 04:10 purge step payloads, notifications, files
         |- mcp-tool-sweep     cron :20   refresh tool lists, purge abandoned flows
         \- stale-run-sweep    cron */10  close dead runs, enforce VM caps
```

The important structural property: **one orchestration loop, two execution strategies.**
`lib/agent/runner.ts` is shared by chat and background runs; the difference is injected as
a `Durability` adapter (`lib/agent/durability.ts`) plus an optional `ApprovalGate`. Chat
runs everything inline in one HTTP request with a deadline; a task run wraps each model
call and each tool call in `step.run(...)` so Inngest memoises completed work.

## 6. Key data flows

### 6.1 Chat turn

1. `POST /api/agents/:id/chat` -> `getCurrentUser` -> `modelNotice()` gate -> body
   validation (8,000-character cap, timezone validated with `Intl`).
2. `getOwnedAgent` -> 404 if the agent is not the caller's.
3. `rateLimit(chatPerMinute)`, `rateLimit(chatPerDay)` -> 429 with `Retry-After`.
4. `tokenBudget(user)` -> 429 if the month or rolling-24 h allowance is spent.
5. `claimConversation` (one conditional `UPDATE` on `busy_until`) -> 409 if busy.
6. The user message is persisted; the last 40 messages are read as history.
7. `runAgent(...)` streams `text` / `activity` / `note` / `approval` events as NDJSON.
8. `finally`: the assistant reply is persisted, the lease released, the stream closed.

### 6.2 The agent loop (`drive()` in `lib/agent/runner.ts`)

Per iteration (max 15 chat / 25 background; `LIMITS` near the top of the file):

- Deadline check, so the turn stops cleanly with a "say continue" note rather than being
  killed by the host.
- `fitToBudget(messages, requestTokenBudget(), ...)` trims the request to the provider's
  per-request token limit (`lib/agent/context-budget.ts`).
- Stream one model turn; stitch fragmented `tool_calls`; capture `usage` (including Groq's
  `x_groq` shape) and `url_citation` annotations.
- Recovery paths: a provider that refuses a bad or unknown tool call is retried up to twice
  with an "only these tools" reminder (`isToolSlip`); a native server-tool refusal retries
  without native tools; the main model's **daily** limit switches to `AI_FALLBACK_MODEL`.
- Per tool call: budget / time / lookup gates -> `executeCall` -> JSON parse -> schema check
  (`checkToolArgs`) -> egress guard -> if `approval === "always"` pause, else run under a
  timeout -> trim output to 20,000 characters -> `tool` message back to the model.
- Every step is logged through an async `stepLogger`: chat writes fire-and-forget with a
  `flush()` barrier before the run is finalised, while durable runs number steps from the
  database (an in-memory counter would collide after memoisation).
- After a run that executed code, `uncheckedNumbers()` text-matches every number in the
  reply against what the run actually saw (`lib/agent/number-check.ts`) and warns the user
  about any it cannot account for.

### 6.3 Approval (two paths, one decision model)

- **Chat** (decision D35): the turn **ends** with `status: waiting_approval` and the whole
  model conversation is stored in `approvals.resume`. `POST /api/approvals/:id` claims the
  decision with one conditional update, runs the **stored** payload (re-validated against
  the tool's schema), and `resumeAgent` continues the turn in a second request.
- **Background** (decision D41): the run stays parked. `awaitApproval` writes a
  notification, then loops 24 times over (`step.run` read of the row ->
  `step.waitForEvent("approval/decided", "1h")`). The **row**, not the event, is
  authoritative, so a lost event costs an hour rather than the whole day.

### 6.4 Background task

`task-scheduler` (cron `*/5`) -> `claimDueTasks()` advances `next_run_at` under a claim ->
`step.sendEvent` with id `task-<id>-<dueAt>` (idempotent per due time) -> `agent-task-run`
(concurrency 1 per `taskId`) -> memoised `load-task` snapshot -> daily-run cap -> token
budget -> `runAgent` with durable steps -> `deliverTaskResult` (in-app notification and/or
Resend email).

### 6.5 Connecting an account

- **Gmail:** its own OAuth flow, separate from sign-in. `start` mints an HMAC-signed `state`
  (`lib/integrations/oauth-state.ts`, signed with `NEXTAUTH_SECRET`) plus a one-time nonce
  in an `httpOnly` cookie; `callback` verifies the signature, the age (10 minutes) and the
  nonce in constant time, exchanges the code, and stores the tokens encrypted.
- **MCP (Notion, Jira):** `lib/mcp/oauth.ts` walks RFC 9728 protected-resource metadata,
  registers Omnix dynamically per **issuer** (`mcp_clients`), builds a PKCE S256
  authorization URL carrying the RFC 8707 `resource` parameter and **our** narrowed scopes,
  stores the flow in `mcp_oauth_flows`, and checks the RFC 9207 issuer on the way back
  before exchanging the code.
- Tokens are encrypted with AES-256-GCM, AAD-bound to `connection:<userId>:<provider>`
  (`lib/crypto.ts`), so a ciphertext copied into another user's row will not decrypt.

### 6.6 VM tool call

A `sandbox.*` tool calls `sandboxForTool(userId, agentId, signal)`, which claims the row and
starts or resumes the VM: `Sandbox.create({ timeoutMs, lifecycle: { onTimeout: "pause" },
metadata: { agentId }, resolution, network: { allowPublicTraffic: true } })`. A one-time
background `pip install --user pandas matplotlib requests` runs on first start. The command
then executes, mirrored into an `xfce4-terminal` window on the VM desktop so the user can
watch it on the live screen, and stdout/stderr are clipped to 8,000 characters and returned
**marked untrusted**. Paths are confined to `/home/user` by `homePath()` in
`lib/tools/sandbox.ts`.

## 7. Security model as built

- **Authentication:** NextAuth JWT, GitHub + Google. No credentials provider, no MFA.
  `getCurrentUser()` resolves the session **by email** to a `users` row; a session whose row
  is gone counts as signed out (deliberate, since a JWT cannot be revoked).
- **Authorisation:** one pattern, applied consistently - `getCurrentUser()` then
  `getOwnedAgent()` or an ownership-scoped query. Every write in `lib/sandbox` and
  `lib/integrations/connections` additionally scopes by `user_id` in the `WHERE` clause.
  **There is no role model and no RBAC.**
- **Credential isolation:** tokens never leave the server, are decrypted per tool call
  (`openConnection`), never enter a prompt, and nothing from `process.env` is passed into a
  VM. `logStep` runs `redact()` over every payload (a key regex covering
  token/secret/password/credential/api-key/authorization/cookie, plus URL userinfo and
  query scrubbing).
- **Prompt-injection defence, layered:** untrusted-output labelling per tool result;
  approval by default for `write` and always for `destructive` (the risk floor in
  `lib/tools/selection.ts`); MCP tools are treated as writes unless the name is on a
  hand-reviewed `readOnlyTools` list, deliberately ignoring the server's own
  `readOnlyHint`; and the exfiltration guard (`lib/agent/egress.ts`) forces approval on
  every outbound path when the agent can read a connected account, unless the URL came
  from the user's own message.
- **SSRF:** `web.fetch` uses a `publicOnlyAgent` undici dispatcher plus a pre-check, and
  follows redirects manually so each hop is re-checked.
- **Abuse and cost:** Postgres fixed-window rate limits (six named limits), 50 background
  runs per user per day, monthly VM minutes enforced at start / per VM tool call / by E2B's
  own timer / by the 10-minute sweep, and a per-user token budget (month plus rolling 24 h).
- **Retention:** the nightly sweep blanks `run_steps.payload` after 30 days, deletes
  notifications after 90, deletes shared files after 30, and deletes expired rate-limit rows.
- **Production guards:** `modelConfigProblem()` refuses an unset or OpenRouter `:free` model
  in production; `/api/inngest` returns 503 while the signing or event key is missing or a
  placeholder.

## 8. Testing and CI - what actually exists

There is **no test framework**. There are 13 hand-written verification scripts in
`scripts/`, each a plain Node script with a `check(name, condition)` counter, run through
`node --no-warnings` with a TypeScript alias hook.

| Script | What it exercises | Needs |
|---|---|---|
| `verify:model` (248 ln) | model/provider resolution, production refusals | nothing |
| `verify:inngest` (106 ln) | Inngest mode and config-problem detection | nothing |
| `verify:egress` (61 ln) | the D54 exfiltration guard | DB |
| `verify:limits` (163 ln) | rate limits and VM-cap refusals | DB |
| `verify:account-deletion` (119 ln) | cascade and revocation ordering | DB |
| `verify:deadline` (165 ln) | the chat-turn deadline against a fake model server | DB |
| `verify:vm` (257 ln) | VM lifecycle; `--live` hits E2B | DB (+E2B for `--live`) |
| `verify:mcp` (383 ln) | MCP mapping and flows; `--live` hits Notion and Atlassian | DB (+net for `--live`) |
| `verify:data` (159 ln) | export and chat delete; asserts tokens are never exported | DB |
| `verify:numbers` (63 ln) | the number check | nothing |
| `compare`, `compare-all` | design-reference screenshot comparison | Playwright |
| `db-baseline` | one-off baseline helper | DB |

CI (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request:
`lint`, `typecheck`, `build`, `verify:model`, `verify:inngest`; then a second job against a
fresh Postgres 17 service that applies the `drizzle/` migrations and runs the DB-backed
verify scripts.

**Verified during this audit:** `npx tsc --noEmit` exits 0 on the current tree.

**Not covered by any automated check:** every live third-party path - a real Gmail OAuth
exchange, a real MCP consent screen, `tools/call` against Notion or Jira, Resend email
delivery, an approval inside a background run, and an Inngest step retry. `docs/08-roadmap.md`
states each of these honestly as unproven, which is to the author's credit and is the single
most important thing to fix.

## 9. Deployment configuration

- Vercel-shaped: `maxDuration` is set per route (`300` for chat, approvals and
  `/api/inngest`; `60` on the agent page for its server actions) and a chat turn is given an
  internal deadline 15 s inside that.
- `proxy.ts` at the repository root (887 bytes) is a local development helper, not part of
  the request path.
- Environment surface (`.env.example`, 20 variables): `DATABASE_URL`, `NEXTAUTH_*`,
  `GITHUB_*`, `GOOGLE_*`, `INNGEST_*`, `GROQ_API_KEY` / `AI_MODEL`, `TAVILY_API_KEY`,
  `RESEND_API_KEY` / `EMAIL_FROM`, `TOKEN_ENCRYPTION_KEY`, `E2B_API_KEY`, `SLACK_*`.
  Read by code but **not** documented in `.env.example`: `AI_PROVIDER`,
  `AI_FALLBACK_MODEL`, `AI_REQUEST_TOKENS`, `AI_REASONING_EFFORT`, `AI_CHAT_WEB_LOOKUPS`,
  `AI_DAILY_TOKENS_PER_USER`, `AI_UNLIMITED_USERS`, `AI_BASE_URL`, `OPENROUTER_API_KEY`,
  `OPENROUTER_MODEL`, `INNGEST_DEV`.
- `.env` is correctly git-ignored and has never been committed (verified: `git ls-files`
  lists only `.env.example`, and `git log --all -- .env` is empty).
- No Dockerfile, no infrastructure-as-code, and no staging/production environment
  definition in the repository.
