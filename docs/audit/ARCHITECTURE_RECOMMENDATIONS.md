# Architecture recommendations (audit, 8 December 2026)

Based on [CURRENT_ARCHITECTURE.md](CURRENT_ARCHITECTURE.md) and
[FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md). Everything here is a recommendation,
not an observation - the facts are in those two documents.

## 0. The headline judgement

**Extend. Do not rewrite, and do not re-platform.**

The case against a rewrite is concrete:

1. The hardest parts are already built and built well: a provider-quirk-tolerant
   model/tool loop, a durable-step abstraction that lets chat and background runs share
   one code path, a correct timezone/DST cron engine, claim-based concurrency control on
   conversations, tasks and VMs, AAD-bound token encryption, and a layered prompt-injection
   defence that includes an exfiltration guard most products ship without.
2. The target stack differences (NestJS, Prisma, Redis, TanStack Query, WebSockets,
   LangGraph) are **not** requirements - they are one way to meet requirements that this
   codebase already meets another way. Swapping them buys nothing and costs months.
3. What is missing is almost entirely *additive*: memory, billing, browser control, more
   connectors, observability. None of it requires touching the orchestration loop.

There are exactly **four** places I would change the shape of the code rather than add to
it, listed in section 3.

## 1. Keep as-is (working, do not touch)

| Component | Why it stays |
|---|---|
| `lib/agent/runner.ts` + `lib/agent/durability.ts` | The `Durability` injection point is the single best decision in the repository: one loop, two execution strategies. A framework (LangGraph) would force a rewrite and lose the provider-specific error recovery that took real debugging to get right. |
| `lib/tools/*` (`types`, `registry`, `selection`, `schema`) | A genuine unified tool registry with a non-overridable risk floor. This is the correct seam for every future connector. |
| Inngest for background work | Durable steps, cron, `waitForEvent`, per-key concurrency and idempotent event ids - all of it already load-bearing. Temporal would be a downgrade in operational cost for a solo developer; BullMQ would require a Redis instance and a long-running worker you do not currently need. |
| Drizzle + generated migrations | Typed, reviewable SQL, baselined, applied in CI against a fresh Postgres. |
| Postgres-backed rate limits | Correct for serverless. Revisit only if write volume becomes a problem. |
| `lib/crypto.ts` AAD binding | Keep the design; add rotation (section 3.4). |
| Server actions for mutations | Fewer moving parts than a REST layer. Add REST only where an *external* caller needs it. |
| NDJSON streaming for chat | Simpler than WebSockets and already working. |
| `runsIn: "server" \| "sandbox"` | The two-path principle, correctly encoded. |

## 2. Target architecture (the shape to grow into)

A modular monolith with five new modules and one new seam. Nothing becomes a service.

```
                        ┌─────────────────────────────────────┐
                        │  Next.js app (one deployment)       │
   browser ── HTTPS ───▶│                                     │
        ▲               │  app/            UI + routes        │
        │  SSE          │  app/api/events  ◀── NEW: run bus   │
        └───────────────│                                     │
                        │  lib/agent       orchestration      │
                        │    + planner     ◀── NEW            │
                        │  lib/memory      ◀── NEW            │
                        │  lib/billing     ◀── NEW            │
                        │  lib/audit       ◀── NEW            │
                        │  lib/tools       registry (keep)    │
                        │  lib/integrations + lib/mcp (keep)  │
                        │  lib/sandbox                        │
                        │    └ SandboxProvider ◀── NEW seam   │
                        │  lib/inngest     workers (keep)     │
                        └──────────┬──────────────────────────┘
                                   │
     ┌─────────────┬───────────────┼──────────────┬─────────────┐
     ▼             ▼               ▼              ▼             ▼
  Postgres      Inngest        Groq/OpenRouter   E2B      Stripe/Razorpay
  + pgvector    Cloud          (+ BYOK keys)   (or Daytona)
     │
     └── object storage (R2/S3) for shared files  ◀── NEW
```

### 2.1 New module: `lib/memory`

Three layers, smallest first. Resist building all three at once.

```ts
// lib/memory/index.ts - the whole public surface
export async function recall(agentId: string, query: string, limit?: number): Promise<MemoryHit[]>
export async function remember(input: { agentId: string; runId: string; kind: MemoryKind; content: string }): Promise<void>
export async function forget(agentId: string, memoryId: string): Promise<void>
export async function listMemories(agentId: string, cursor?: string): Promise<MemoryPage>
```

Schema (one table, one extension):

```sql
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE agent_memories (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  agent_id    uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  user_id     integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL,              -- 'fact' | 'preference' | 'outcome'
  content     text NOT NULL,
  embedding   vector(1536),               -- nullable: layer 1 works without it
  source_run  uuid REFERENCES runs(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  expires_at  timestamptz
);
CREATE INDEX agent_memories_agent_idx ON agent_memories (agent_id, created_at DESC);
-- add the HNSW index only when layer 3 lands:
-- CREATE INDEX ON agent_memories USING hnsw (embedding vector_cosine_ops);
```

- **Layer 1 (P0, no embeddings):** inject the agent's N most recent memories into
  `buildSystemPrompt()`, and give the agent two tools - `memory.save` and `memory.search`
  (keyword/`ILIKE`). This alone delivers "the agent remembers me across conversations",
  which is the actual user-visible promise, and needs no pgvector.
- **Layer 2 (P1):** add embeddings and switch `memory.search` to vector similarity, keeping
  the keyword path as a fallback. Neon supports pgvector, so no new infrastructure.
- **Layer 3 (P2):** document ingestion and retrieval.

Crucially: `recall()` must take `agentId` and the query must always carry
`WHERE agent_id = $1`, so isolation is structural rather than remembered.

### 2.2 New seam: `SandboxProvider`

E2B types currently leak out of `lib/sandbox` into `lib/tools/sandbox.ts` (it imports
`Sandbox` and `CommandExitError` from `@e2b/desktop` directly). Close that.

```ts
// lib/sandbox/provider.ts
export interface SandboxHandle {
  runCommand(cmd: string, opts: { timeoutMs: number; background?: boolean; env?: Record<string,string> }): Promise<CommandResult>;
  writeFile(path: string, data: string | Uint8Array): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  listFiles(path: string): Promise<FileEntry[]>;
  openUrl(url: string): Promise<void>;
  screenshot(): Promise<Uint8Array>;      // for browser control
  screenUrl(): Promise<{ url: string; expiresAt: Date }>;
  metrics(): Promise<SandboxMetrics>;
}

export interface SandboxProvider {
  readonly id: "e2b" | "daytona" | "modal";
  create(spec: SandboxSpec): Promise<{ providerId: string; handle: SandboxHandle; expiresAt: Date }>;
  connect(providerId: string, opts: { timeoutMs: number }): Promise<SandboxHandle>;
  pause(providerId: string): Promise<void>;
  kill(providerId: string): Promise<void>;
  info(providerId: string): Promise<{ state: "running" | "paused" | "gone"; endAt?: Date }>;
}

export type SandboxSpec = {
  timeoutMs: number;
  metadata: Record<string, string>;
  resolution: [number, number];
  /** NEW: the egress allow-list. [] means no outbound internet. */
  allowedHosts: string[];
  /** NEW: hard resource ceilings. */
  limits: { cpu: number; memoryMb: number; diskMb: number };
};
```

`lib/sandbox/index.ts` keeps the entire state machine, the claim logic and the usage
accounting - only the E2B calls move behind `provider()`. The payoff is not provider
portability for its own sake; it is that `allowedHosts` and `limits` become part of the
*contract*, so the next provider cannot silently drop them.

### 2.3 New module: `lib/billing`

The critical move is to delete the `MOCK_CURRENT_PLAN_ID` import from the two enforcement
paths and replace it with one function.

```sql
CREATE TABLE subscriptions (
  user_id              integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  plan_id              text NOT NULL DEFAULT 'free',     -- matches lib/pricing.ts PlanId
  status               text NOT NULL DEFAULT 'active',   -- active|past_due|canceled
  provider             text,                             -- 'stripe' | 'razorpay'
  provider_customer_id text,
  provider_sub_id      text,
  current_period_end   timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
```

```ts
// lib/billing/plan.ts
export const planFor = cache(async (userId: number): Promise<PricingPlan> => { /* row or free */ });
```

Then: `lib/token-budget.ts` and `lib/vm-usage.ts` call `planFor(userId)` instead of
`getPlan(MOCK_CURRENT_PLAN_ID)`. That one change makes the existing, working enforcement
machinery sellable.

For the payment provider: **Stripe** if the primary market is outside India, **Razorpay**
if inside. Pick one; do not abstract over both. Start with **subscriptions only** (fixed
monthly plan with included allowances), not metered billing - usage-based invoicing needs a
cost model you do not yet have, and the allowances already exist and are already enforced.
Credits and prepaid balances are a P2.

### 2.4 New module: `lib/audit`

One append-only table, written from a handful of chokepoints. Not optional once real user
accounts and real OAuth grants exist.

```sql
CREATE TABLE audit_events (
  id         bigserial PRIMARY KEY,
  user_id    integer REFERENCES users(id) ON DELETE SET NULL,
  action     text NOT NULL,        -- 'auth.signin' | 'connection.create' | 'connection.revoke'
                                   -- 'account.export' | 'account.delete' | 'plan.change'
                                   -- 'approval.decide' | 'agent.delete'
  subject    text,                 -- the affected resource id
  detail     jsonb NOT NULL DEFAULT '{}',   -- redacted, same helper as run steps
  ip         text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_user_idx ON audit_events (user_id, created_at DESC);
```

Note `ON DELETE SET NULL`, not `CASCADE`: "this account was deleted" is the one record that
must survive the deletion.

### 2.5 New channel: SSE instead of polling

Replace `AutoRefresh`'s `router.refresh()` loop with one endpoint:

```
GET /api/events?scope=run:<id> | agent:<id> | user
  -> text/event-stream
```

Publish from `lib/agent/runs.ts` (`logStep`, `finishRun`) and `lib/sandbox` (status
transitions). For a single-instance or sticky deployment an in-process emitter is enough;
the moment there are several instances this needs a shared bus, and **that** is the first
genuine justification for Redis in this codebase - not caching, not rate limits.

Interim improvement if SSE is deferred: make the polling interval adaptive (3 s while a run
is `running`, 15 s while `waiting_approval`, stop entirely when terminal). That is a
ten-line change in `AutoRefresh.tsx` and removes most of the waste.

### 2.6 Object storage for shared files

`shared_files.data` is `bytea` in Postgres with the comment "there is no other storage".
Move to R2/S3 with a `storage_key` column and keep `bytea` as a fallback for small files, or
migrate outright. Neon charges for storage and bandwidth; a single 5 MB chart in a row makes
every `SELECT *` on that table expensive.

## 3. What needs refactoring (not rewriting)

### 3.1 Module-level mutable state in a multi-tenant server — P0

`lib/agent/runner.ts` holds `let nativeToolsBlocked = false` at module scope, and
`lib/ai.ts` holds `let mainModelRestsUntil = 0`. Both are per-instance caches of a
provider's refusal, and both are shared across **every user** on that instance. The comments
say this is deliberate, and for a single-tenant hobby deployment it is fine. For a SaaS it
is not: one user's rate-limit response changes another user's agent behaviour.

Fix: move both into a small Postgres-backed `provider_state` table (or a short-TTL row in
the existing `rate_limits` table, keyed by provider+model rather than by user). Low effort,
removes a class of cross-tenant surprise.

### 3.2 Pre-flight-only budget enforcement — P0

`tokenBudget()` is checked before a run; `runs.input_tokens` is written when the run ends.
A single background run with 25 iterations can therefore consume an unbounded amount over
the cap. Fix: thread a running token counter into `drive()` and break the loop when the
*run* crosses the remaining allowance, logging an `error` step with
`reason: "token_budget"` exactly like the existing `max_iterations` path. The plumbing is
already there (`inputTokens`/`outputTokens` are accumulated per turn); only the check is
missing.

### 3.3 `approvals.resume` holds a full private conversation — P1

A paused chat turn stores the whole model conversation - including tool results that may
contain email bodies - in `approvals.resume` as jsonb. It is cleared on decision and on
`expireOverdue()`, but `expireOverdue()` only runs lazily (when the inbox is read, or when a
background run polls). A chat approval that nobody ever decides keeps that payload
indefinitely, and the nightly `retention-sweep` does **not** cover the `approvals` table.

Two fixes, both small: add an `expire-approvals` step to `retentionSweep` that calls a
global `expireOverdue()` (and deletes rows past, say, 90 days), and consider storing only a
reference plus the minimum needed to resume rather than the full transcript.

### 3.4 Encryption key rotation — P1

`TOKEN_ENCRYPTION_KEY` is a single static key with no rotation path. The ciphertext already
carries a `v1:` version prefix, so the design anticipated this. Add envelope support: a
`TOKEN_ENCRYPTION_KEY_PREVIOUS` read on decrypt only, plus a one-off re-encryption script.
Without it, a suspected key compromise means every user reconnecting every account.

### 3.5 Three smaller items

- **`getCurrentUser()` joins on email.** `lib/auth.ts` resolves the session by
  `session.user.email`. If a user changes their GitHub or Google email, they get a brand-new
  empty account. Store the provider subject (`sub`) in the JWT and resolve by a stable
  `(provider, provider_account_id)` pair.
- **Postgres RLS.** Application-level `user_id` scoping is applied consistently today, but
  nothing enforces it. Enabling RLS on the user-owned tables turns "we remembered the
  `WHERE` clause" into "the database will not let us forget". Worth doing before the first
  external contributor.
- **`lib/mock-data.ts` must not be importable from enforcement code.** Add an ESLint
  `no-restricted-imports` rule forbidding `@/lib/mock-data` outside `app/**` components.
  That makes 3.1-style mistakes impossible to reintroduce.

## 4. What to build from scratch

| Thing | Why from scratch |
|---|---|
| `lib/memory` | Nothing exists. |
| `lib/billing` | Nothing exists. |
| `lib/audit` | Nothing exists. |
| Browser-control tools (`browser.click`, `browser.type`, `browser.screenshot`, `browser.extract`) | `sandbox.open_browser` opens a URL and stops there. Build these on the `SandboxHandle` seam, using E2B Desktop's own automation primitives rather than shipping Playwright into the VM. |
| Telegram connector | No OAuth dance (a bot token), so it is the cheapest way to go from 3 to 4 working integrations and to complete the product-vision example. Store the token in `connections` with `kind: "builtin"` so it inherits the existing encryption. |
| SSE endpoint + emitter | Nothing exists. |
| Cost model (`lib/pricing/costs.ts`) | Unit costs per 1M tokens per model, per VM-second, per search - then a `cost_cents` column on `runs`. Required before any usage-based pricing claim is honest. |

## 5. Minimum additional dependencies

Deliberately short. Each line is a real need, not a target-list tick.

| Dependency | For | Notes |
|---|---|---|
| `@sentry/nextjs` | error aggregation | The single highest-value addition in this document. Without it, production failures are invisible. |
| `stripe` **or** `razorpay` | payments | One, not both. |
| pgvector (a Postgres extension, not an npm package) | memory layer 2 | Neon supports it; no new infrastructure. |
| An embeddings provider | memory layer 2 | Groq does not serve embeddings; either add OpenAI/Voyage for this one call, or defer layer 2. Layer 1 needs nothing. |
| `@aws-sdk/client-s3` (or the R2 SDK) | shared-file storage | Only when moving off `bytea`. |
| `vitest` | tests | See section 7. |

**Explicitly recommended against:** NestJS, Prisma, Redis (until SSE fan-out needs it),
TanStack Query, LangChain, LangGraph, Temporal, BullMQ, Trigger.dev, Composio, Nango,
Pipedream. Each would displace something that already works.

## 6. Security improvements, in priority order

1. **Sandbox egress allow-list (P0).** An agent with no connected accounts has unrestricted
   outbound code execution in a VM you pay for. That is an abuse vector (proxy, scanning,
   mining) independent of prompt injection. Default to a deny-list posture: allow
   `pypi.org`, `files.pythonhosted.org` and whatever the agent's own tools need; require an
   explicit user opt-in per agent for open internet.
2. **Close the inbound hole (P0).** `allowPublicTraffic: true` exists only so the live-screen
   iframe works. Proxy the screen through an authenticated Omnix route (short-lived signed
   URL -> server-side fetch/WebSocket relay) and set `allowPublicTraffic: false`.
3. **Per-run token ceiling (P0).** Section 3.2.
4. **Sentry (P0).** A security incident you cannot see is one you cannot respond to.
5. **Resource quotas on sandboxes (P1).** CPU/memory/disk in `SandboxSpec`.
6. **`audit_events` (P1).** Section 2.4.
7. **Key rotation (P1).** Section 3.4.
8. **Postgres RLS (P1).** Section 3.5.
9. **Expire-approvals sweep (P1).** Section 3.3.
10. **Per-provider rate limiting (P1).** Nothing currently stops many agents exhausting one
    shared Notion/Atlassian OAuth client's rate limit, which would degrade every user at once.
11. **Rotate the Google OAuth client secret (P0, operational).** A value from the local
    `.env` was surfaced into an assistant context during this session. `.env` is correctly
    git-ignored and was never committed, so the repository is clean - but the secret should
    be rotated in Google Cloud Console as a matter of hygiene, and `GOOGLE_CLIENT_SECRET`
    moved to the host's environment store for deployment.

## 7. Testing strategy

There is no test framework, and 13 bespoke verification scripts instead. Those scripts are
good - genuinely thorough, with real assertions - but they are not a substitute, because
they cannot be run selectively, do not fail fast, and produce no coverage signal.

Recommendation: **keep the scripts, add vitest beside them.**

- `vitest` for the pure logic that currently has no harness or lives inside a script:
  `lib/schedule/cron.ts`, `lib/agent/context-budget.ts`, `lib/agent/number-check.ts`,
  `lib/agent/egress.ts`, `lib/tools/schema.ts`, `lib/crypto.ts`, `lib/token-budget.ts`
  (`judgeTokenBudget` is already a pure function taking its inputs - clearly written to be
  tested).
- Keep the `verify:*` scripts for DB-backed and `--live` integration checks; they are
  already in CI and already correct.
- Add a **recorded-fixture** layer for the UNVERIFIED third parties: capture one real Gmail
  and one real Notion exchange (redacted) and replay it against the tool code. That converts
  the largest category in the gap analysis from UNVERIFIED to a regression-protected
  IMPLEMENTED, which is worth more than any new feature.
- Add one end-to-end smoke test (Playwright is already a devDependency): sign in -> create
  agent -> send a message -> see a streamed reply.
