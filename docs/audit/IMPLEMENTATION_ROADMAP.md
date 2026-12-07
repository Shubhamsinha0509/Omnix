# Implementation roadmap (audit, 8 December 2026)

Ordered phases for closing the gap in [FEATURE_GAP_ANALYSIS.md](FEATURE_GAP_ANALYSIS.md),
using the architecture in [ARCHITECTURE_RECOMMENDATIONS.md](ARCHITECTURE_RECOMMENDATIONS.md).

Scoped for **one developer**. P0 = required for a sellable MVP. P1 = needed shortly after.
P2 = later.

This roadmap intentionally does **not** restate `docs/08-roadmap.md`. That document tracks
the author's build phases 0-7; this one starts from where the code actually is and is
ordered by what unblocks what.

---

## Dependency map

```
Phase 1  Foundation & corrections  (plan source, per-run budget, state, Sentry, tests)
   │
   ├────────────────────────────────────────────┐
   ▼                                            ▼
Phase 2  Prove the integrations          Phase 4  Sandbox hardening
   (Gmail + Notion/Jira live walk)          (egress, inbound, quotas, provider seam)
   │                                            │
   ▼                                            ▼
Phase 3  Connector breadth               Phase 5  Browser control
   (Telegram, Calendar, Drive, GitHub,       (needs the provider seam)
    per-provider limits)
   │                                            │
   └──────────────┬─────────────────────────────┘
                  ▼
           Phase 6  Memory  (layer 1 -> 2)
                  │
                  ▼
           Phase 7  Planning & orchestration polish
                  │
         ┌────────┴────────┐
         ▼                 ▼
  Phase 8  Realtime   Phase 9  Billing
  & observability     (needs Phase 1 plan source
                       + Phase 10 cost model)
         └────────┬────────┘
                  ▼
           Phase 10  Production readiness
```

Read-order constraints that matter:

- **Phase 1 before Phase 9.** `planFor(userId)` must replace `MOCK_CURRENT_PLAN_ID` before
  payments mean anything.
- **Phase 4 before Phase 5.** Browser control adds capability to the VM; restrict the VM
  first.
- **Phase 2 before Phase 3.** Prove one OAuth connector end to end before adding four more
  built on the same untested assumptions.
- **Phase 6 after Phase 2.** Memory is most valuable once agents actually read real accounts.
- Authentication, user management, agent CRUD, tool registry, task scheduling and the run
  log are all **already done** and gate nothing.

---

## Phase 1 — Foundation and architecture corrections

**Objective.** Remove the three things that make the existing, working machinery unsafe or
unsellable, and make failures visible.

**Features**
1. `subscriptions` table + `lib/billing/plan.ts` `planFor(userId)`; replace
   `MOCK_CURRENT_PLAN_ID` in `lib/token-budget.ts` and `lib/vm-usage.ts`. No payments yet -
   everyone is still on `free`, but the plan now comes from a row.
2. Per-run token ceiling inside `drive()`: break the loop and log
   `error { reason: "token_budget" }` when the run crosses the remaining allowance.
3. Move `nativeToolsBlocked` (`lib/agent/runner.ts`) and `mainModelRestsUntil`
   (`lib/ai.ts`) out of module scope into a `provider_state` table.
4. Sentry (`@sentry/nextjs`), with `console.error` call sites in `lib/agent`,
   `lib/sandbox`, `lib/integrations` and the route handlers routed through it.
5. `vitest` + the first pure-logic suites: `judgeTokenBudget`, `lib/agent/egress.ts`,
   `lib/tools/schema.ts`, `lib/crypto.ts`, `lib/agent/context-budget.ts`.
6. ESLint `no-restricted-imports` banning `@/lib/mock-data` outside `app/**`.
7. Enforce the agent-count allowance in `createAgent()` (currently displayed, never checked).

**Files likely to change.** `db/schema.ts`, a new `drizzle/0001_*.sql`, `lib/billing/`
(new), `lib/token-budget.ts`, `lib/vm-usage.ts`, `lib/agent/runner.ts`, `lib/ai.ts`,
`app/workspace/actions.ts`, `eslint.config.mjs`, `.github/workflows/ci.yml`,
`app/workspace/usage/page.tsx`, `lib/mock-data.ts`.

**Dependencies.** None.

**Acceptance criteria**
- A user whose `subscriptions.plan_id` is `pro` gets Pro token and VM allowances, proven by
  a test that flips the row.
- A background run that would exceed the remaining monthly tokens stops mid-run with a
  `token_budget` error step, and the user sees a note.
- No module-level mutable provider state remains (grep for `^let ` in `lib/`).
- A thrown error in a route handler appears in Sentry.
- `npm test` runs in CI alongthe existing `verify:*` scripts.

**Testing.** Unit: all five suites above. Integration: extend `verify:limits` with a
plan-change case. Manual: trigger an error, confirm it reaches Sentry.

**Complexity.** Medium. **Priority.** P0.

---

## Phase 2 — Prove the integrations (agent lifecycle end to end)

**Objective.** Convert the largest UNVERIFIED block into verified, regression-protected
behaviour. **Nothing else in this roadmap matters if Gmail does not actually work.**

**Features**
1. Walk Gmail live: connect -> `gmail.search` -> `gmail.read` -> `gmail.create_draft` ->
   `gmail.send` with an approval, in chat. Fix what breaks (real MIME parsing and token
   refresh are the likely failure points).
2. Walk Notion and Jira live: consent screen -> `tools/list` -> a read tool in chat -> a
   write tool with an approval.
3. Walk an approval **inside a background run**: a scheduled task asks for `gmail.send`,
   the card appears in the Inbox, it is approved, and the run carries on and delivers.
4. Walk Resend email delivery with a real `RESEND_API_KEY`.
5. Force one Inngest step retry (kill the process mid-run) and confirm nothing is
   re-executed that already happened.
6. Capture redacted fixtures from (1) and (2); add a replay suite so these paths never
   silently regress.
7. Record each walk-through in `docs/08-roadmap.md` the way Phases 4-6 already are.

**Files likely to change.** `lib/integrations/gmail.ts`, `lib/tools/gmail.ts`,
`lib/mcp/client.ts`, `lib/mcp/oauth.ts`, `lib/delivery/email.ts`, `lib/inngest/tasks.ts`,
plus new fixtures and tests.

**Dependencies.** Phase 1 (so a failure is visible). Needs real Google Cloud credentials
(already configured per the roadmap), a Notion and an Atlassian account, and a Resend key.

**Acceptance criteria**
- Each of the six walks is recorded with a date and an outcome.
- The replay suite passes in CI with no network access.
- Every status in section E of the gap analysis moves from UNVERIFIED to IMPLEMENTED or to a
  named defect.

**Testing.** Manual walk-throughs, then fixture replay in CI. Keep `verify:mcp --live` as
the periodic real-network check.

**Complexity.** Medium (the work is debugging, not building). **Priority.** P0.

---

## Phase 3 — Tool integrations and permissions (breadth)

**Objective.** Go from 3 connectable integrations to 7, and stop one tenant degrading
another through a shared OAuth client.

**Features**
1. **Telegram** (`kind: "builtin"`, bot token, no OAuth): `telegram.send_message`,
   `telegram.get_updates`. Cheapest win, and completes the product-vision example.
2. **Google Calendar** and **Google Drive** - reuse the existing Google OAuth flow and
   `lib/integrations/google.ts` refresh; add scopes and tools. Low marginal cost because
   the hard part (signed state, nonce, refresh, revocation) already exists.
3. **GitHub** connector (separate from the GitHub sign-in provider).
4. **Per-provider rate limiting**: extend `lib/rate-limit.ts` with provider-scoped keys and
   apply them in `callTool()` before a provider call; surface a 429 as a readable tool error.
5. **Slack**: create the Slack app, get workspace approval, fill in `readOnlyTools` from a
   real `tools/list`, enable the tile.
6. Remove the corresponding entries from `MOCK_INTEGRATIONS`.

**Files likely to change.** `lib/tools/` (new tool files), `lib/integrations/google.ts`,
`lib/integrations/` (new `telegram.ts`, `github.ts`), `lib/tools/registry.ts`,
`lib/rate-limit.ts`, `lib/mcp/servers.ts`, `lib/mock-data.ts`,
`app/workspace/integrations/`.

**Dependencies.** Phase 2 (the OAuth and MCP paths must be proven first).

**Acceptance criteria**
- Each new integration connects, lists tools, executes a read and a write-with-approval.
- A tool grant still defaults to off and the risk floor still applies (regression test).
- Hitting a provider's limit produces a readable error, not a run failure.
- 7 of 9 target integrations connectable (HubSpot deferred to P2).

**Testing.** Unit tests per tool's argument schema and summariser; one live walk per
connector; a `verify:` script for per-provider limits.

**Complexity.** Medium. **Priority.** P1 (Telegram P0 if the demo depends on it).

---

## Phase 4 — Sandbox infrastructure hardening

**Objective.** Make the VM safe to hand to a stranger. Today it has unrestricted outbound
internet and accepts unauthenticated inbound traffic.

**Features**
1. `SandboxProvider` / `SandboxHandle` interfaces; move every `@e2b/desktop` import behind
   them (`lib/tools/sandbox.ts` must stop importing E2B types).
2. `allowedHosts` in `SandboxSpec`: deny-by-default egress with a small default allow-list
   (PyPI and whatever the agent's own tools require), plus a per-agent opt-in for open
   internet, shown in the UI as a clearly-labelled setting.
3. `allowPublicTraffic: false`. Serve the live screen through an authenticated Omnix route
   with a short-lived signed URL instead of a raw E2B address in an iframe.
4. CPU / memory / disk quotas in `SandboxSpec`.
5. Persist sandbox metrics (sampled, not per-request) and attribute VM seconds to the run
   that caused them, closing the open Phase 6 roadmap item.
6. A user-visible "reset this VM" action, plus a documented recovery path for a VM lost on
   the provider's side.

**Files likely to change.** `lib/sandbox/index.ts`, `lib/sandbox/provider.ts` (new),
`lib/sandbox/e2b.ts` (new), `lib/tools/sandbox.ts`, `db/schema.ts` (`sandbox_metrics`,
`runs.vm_seconds`), `components/custom/workspace/VmCard.tsx`,
`app/workspace/agent/[id]/vm/actions.ts`, `scripts/verify-vm.ts`.

**Dependencies.** Phase 1 (Sentry, to see what breaks). Independent of Phases 2-3.

**Acceptance criteria**
- Code in a VM cannot reach an address outside the allow-list (proved by a run that tries).
- A raw E2B sandbox URL fetched without an Omnix session is refused.
- A program that tries to allocate beyond the memory quota is killed by the sandbox, not by
  the host.
- `grep -r "@e2b" lib/ --include=*.ts` matches only files under `lib/sandbox/`.
- A run that used its VM shows VM seconds on the run detail page.

**Testing.** Extend `verify:vm` with egress-denied, quota and inbound-refused cases
(`--live`). Unit-test the provider seam with a fake provider.

**Complexity.** High. **Priority.** P0 (items 1-3), P1 (items 4-6).

---

## Phase 5 — Browser control

**Objective.** Make `sandbox.open_browser` actually useful. Right now the agent can open a
page and cannot do anything with it - which is the one capability a VM is uniquely needed for.

**Features**
1. `browser.open`, `browser.click`, `browser.type`, `browser.scroll`, `browser.screenshot`,
   `browser.extract_text` on the `SandboxHandle` seam.
2. Screenshots returned to the model where the model supports images; otherwise an
   accessibility-tree / text extraction fallback.
3. The egress guard (`lib/agent/egress.ts`) extended to the new tools - the existing
   `URL_TOOLS` set must gain every new navigation tool, or the exfiltration guard has a hole.
4. Prompt guidance in `vmRules()` for when to use the browser rather than `web.fetch`.

**Files likely to change.** `lib/tools/browser.ts` (new), `lib/tools/registry.ts`,
`lib/sandbox/provider.ts`, `lib/agent/egress.ts`, `lib/ai.ts`.

**Dependencies.** Phase 4 (the seam, and the restrictions - do not add navigation power to
an unrestricted VM).

**Acceptance criteria**
- An agent can log into a test site, fill a form, and report what it saw, with each step in
  the run timeline.
- Every new tool is in `URL_TOOLS`, proved by a test asserting the egress guard fires.
- Each tool is `write` risk at minimum and off by default.

**Testing.** Unit tests for schemas and the egress-set membership; one live walk against a
test page.

**Complexity.** High. **Priority.** P1.

---

## Phase 6 — Persistent memory

**Objective.** Deliver the product-vision promise of "persistent agent memory". Build layer 1
only, then stop and see whether layer 2 is needed.

**Features (layer 1, no embeddings)**
1. `agent_memories` table (embedding column nullable from the start).
2. `lib/memory/index.ts`: `remember`, `recall`, `forget`, `listMemories`.
3. Tools `memory.save` (write, approval `never` - it is the agent's own store) and
   `memory.search` (read, keyword).
4. Inject the agent's most recent / most relevant memories into `buildSystemPrompt()` under
   a token budget, so a large memory store cannot crowd out the conversation.
5. A **Memory** tab in `AgentConfigPanel` - list, search, edit and delete. This closes the
   "memory management" screen gap and is also the honest answer to "what does it know about
   me".
6. Raise `MAX_AGENT_INSTRUCTIONS` from 1,000; the vision's example instruction does not fit.

**Features (layer 2, P2)**
7. Embeddings + pgvector HNSW index; `memory.search` switches to similarity with the keyword
   path as fallback.

**Files likely to change.** `db/schema.ts`, new migration, `lib/memory/` (new),
`lib/tools/registry.ts`, `lib/ai.ts`, `lib/agent/runner.ts` (memory injection),
`components/custom/workspace/AgentConfigPanel.tsx` + a new `AgentMemory.tsx`,
`lib/agent-limits.ts`, `lib/export.ts` (memories must be exportable), `lib/account.ts`.

**Dependencies.** Phase 2 (memory is most valuable once agents read real accounts).

**Acceptance criteria**
- A fact told to an agent in conversation A is available in conversation B.
- `recall(agentId, …)` cannot return another agent's memory - asserted by a test with two
  agents owned by the same user, and two owned by different users.
- Memories appear in "Download my data" and are deleted with the agent and with the account.
- Prompt growth is bounded: a 10,000-memory agent still produces a request inside the
  provider's token budget.

**Testing.** Unit: isolation, budget, ranking. Integration: a new `verify:memory` script
following the `verify:data` pattern, asserting cross-agent and cross-user isolation.

**Complexity.** Medium (layer 1), High (layer 2). **Priority.** P0 (layer 1), P2 (layer 2).

---

## Phase 7 — Planning and orchestration polish

**Objective.** Make a 25-turn autonomous run inspectable and interruptible. This is a trust
feature, not a correctness one.

**Features**
1. An optional plan step: for background runs and long chat turns, the first model turn
   produces a short structured plan, stored as a `plan` run step and shown in the timeline
   and run panel before the agent acts.
2. Re-planning: on repeated tool failure, feed the failures back and ask for a revised plan
   rather than continuing blindly to the iteration cap.
3. **Cancel a running background task** from the UI - an `agent/task.cancel` event, a
   cancellation check between durable steps, and a wired `AbortSignal`
   (`lib/inngest/tasks.ts` currently passes a signal that is never aborted, by comment).
4. Per-agent model selection and per-agent iteration/budget overrides (`agents.model`,
   `agents.max_iterations`).
5. BYOK: per-user provider keys, encrypted with the existing `lib/crypto.ts`, selected in
   `getModelClient()`. Removes the single biggest variable cost from the business model.

**Files likely to change.** `lib/agent/runner.ts`, `lib/ai.ts`, `db/schema.ts`
(`run_steps.type` gains `plan`; `agents` gains columns; a `user_provider_keys` table),
`lib/inngest/tasks.ts`, `lib/inngest/client.ts`, `components/custom/workspace/RunTimeline.tsx`,
`AgentSettings.tsx`, `app/workspace/settings/`.

**Dependencies.** Phases 1-3.

**Acceptance criteria**
- A background run shows its plan before its first tool call.
- A running task can be cancelled from the UI and the run closes as `cancelled` within one
  step boundary.
- A user with their own Groq key has their runs billed to that key, and the key never
  appears in a log, a prompt or an export.
- An agent configured with a different model uses it, and the production model guard still
  applies.

**Testing.** Unit: plan parsing, cancellation state machine, key selection. Integration:
`verify:model` extended for per-agent and BYOK routing.

**Complexity.** High. **Priority.** P1.

---

## Phase 8 — Monitoring, observability and real-time

**Objective.** Replace polling with push, and make cost visible per run.

**Features**
1. `GET /api/events` (SSE) with `run:`, `agent:` and `user:` scopes; publish from
   `lib/agent/runs.ts` and `lib/sandbox`. Retire `AutoRefresh`. (Interim, if deferred: make
   the polling interval adaptive.)
2. `lib/pricing/costs.ts` - unit costs per model per 1M tokens, per VM-second, per search -
   and a `cost_cents` column on `runs`, computed at `finishRun`.
3. Cost per run on the run detail page; cost per agent and per task on the usage page.
4. `audit_events` table (`lib/audit`) written at: sign-in, connection create/revoke,
   approval decision, export, account delete, plan change.
5. Optional: OpenTelemetry traces around model calls and tool calls, or Langfuse for
   prompt/response inspection. Only if Sentry proves insufficient - do not add both.

**Files likely to change.** `app/api/events/route.ts` (new), `lib/events/` (new),
`lib/agent/runs.ts`, `lib/sandbox/index.ts`, `lib/pricing/costs.ts` (new), `db/schema.ts`,
`lib/audit/` (new), `lib/auth.ts`, `app/workspace/usage/page.tsx`,
`app/workspace/agent/[id]/runs/[runId]/page.tsx`, and the removal of
`components/custom/workspace/AutoRefresh.tsx`.

**Dependencies.** Phase 1 (Sentry). Multi-instance SSE needs a shared bus - this is the
first and only genuine reason to introduce Redis.

**Acceptance criteria**
- A background run's steps appear in the browser within a second, with no polling requests
  in the network tab.
- Every finished run has a `cost_cents` within 5% of the provider's own reported cost.
- Deleting an account leaves an `audit_events` row (`user_id` null, action
  `account.delete`).

**Testing.** Unit: cost computation per model. Integration: an SSE client script asserting
event order. Manual: network-tab check.

**Complexity.** Medium-High. **Priority.** P1 (cost + audit), P1 (SSE).

---

## Phase 9 — Usage metering and billing

**Objective.** Take money. Everything metered is already metered; this phase is the
commercial layer, not the measurement layer.

**Features**
1. Stripe **or** Razorpay (one): products matching `PRICING_PLANS`, checkout session,
   customer portal.
2. Webhook handler updating `subscriptions` (`checkout.session.completed`,
   `customer.subscription.updated/deleted`, `invoice.payment_failed`), idempotent on the
   provider event id.
3. Replace the `ComingSoonButton` on the usage page with real upgrade/downgrade/cancel.
4. Invoice list from the provider's API, replacing `MOCK_INVOICES`.
5. Enforce the remaining allowances: scheduled-task count, web searches per month.
6. Grace behaviour for `past_due`: notify, then drop to Free allowances rather than deleting
   anything (matching the promise already made in `PRICING_FAQ`).
7. Credits / prepaid balance (P2 - only if customers ask for it).

**Files likely to change.** `app/api/billing/webhook/route.ts` (new),
`app/api/billing/checkout/route.ts` (new), `lib/billing/`, `db/schema.ts`
(`billing_events`), `app/workspace/usage/page.tsx`, `lib/pricing.ts`, `lib/tasks.ts`,
`lib/mock-data.ts` (delete `MOCK_INVOICES`, `MOCK_CURRENT_PLAN_ID`).

**Dependencies.** Phase 1 (plan source of truth) and Phase 8 (cost model - you cannot price
honestly without knowing unit cost; `lib/pricing.ts` says so in its own header comment).

**Acceptance criteria**
- A test-mode purchase moves the user to Pro and raises their token and VM allowances
  immediately.
- A cancellation keeps Pro until `current_period_end`, then drops to Free.
- The webhook is idempotent: the same event delivered twice changes nothing the second time.
- A plan change writes an `audit_events` row.
- `MOCK_CURRENT_PLAN_ID` and `MOCK_INVOICES` no longer exist.

**Testing.** Unit: webhook reducer, idempotency, allowance mapping. Integration: provider
test mode + CLI-forwarded webhooks. A `verify:billing` script in the house style.

**Complexity.** Medium. **Priority.** P1 (P0 if revenue is needed before launch).

---

## Phase 10 — Production readiness

**Objective.** Everything that must be true before a stranger signs up.

**Features**
1. Encryption key rotation (`TOKEN_ENCRYPTION_KEY_PREVIOUS` + a re-encryption script).
2. Postgres RLS on the user-owned tables.
3. `expire-approvals` step in `retentionSweep`; `approvals.resume` cannot outlive its window.
4. Stable session identity: resolve the user by provider `sub`, not by email.
5. Startup environment validation: refuse to boot in production with a missing required
   variable, in the style of the existing `modelConfigProblem()` and
   `inngestConfigProblems()`.
6. Privacy policy and terms (hard-blocking: Google OAuth verification requires them).
7. Google OAuth verification + CASA assessment for the restricted Gmail scopes - **start
   this early; the roadmap already warns it takes weeks and money**, and until it is done
   Gmail is limited to 100 test users.
8. Shared files moved from Postgres `bytea` to object storage.
9. Uptime monitoring, alerting on Sentry error rate and on scheduler liveness (a
   `task-scheduler` that stops ticking is currently silent).
10. Documented backup and restore for Postgres; a runbook for a lost VM and for a leaked key.
11. `.env.example` completed with the ten undocumented `AI_*` / `OPENROUTER_*` variables.
12. Load check: 50 concurrent chat turns, 200 scheduled tasks in one tick.

**Files likely to change.** `lib/crypto.ts`, `db/schema.ts` + RLS migration,
`lib/inngest/retention.ts`, `lib/auth.ts`, `lib/setup.ts`, `lib/files.ts`, `.env.example`,
`docs/07-security.md` (checklist), `docs/13-deploy.md`, new `app/privacy`, `app/terms`.

**Dependencies.** All previous phases.

**Acceptance criteria**
- The security checklist in `docs/07-security.md` is fully ticked.
- A rotated encryption key leaves every existing connection usable.
- RLS blocks a cross-tenant query even when the application forgets the `WHERE` clause
  (proved by a test issuing a deliberately unscoped query).
- A missing production variable stops the deployment rather than failing at the first user
  request.
- Google verification is submitted or complete.

**Testing.** A full regression pass (`npm test` + every `verify:*` including `--live`), a
penetration pass focused on tenant isolation and the sandbox boundary, and the load check.

**Complexity.** High. **Priority.** P0 for items 1-5 and 11; P1 for the rest.

---

## Phase 11 (later) — Deferred by design

Not recommended for MVP; listed so they are not forgotten.

| Item | Why deferred |
|---|---|
| Teams / shared workspaces / RBAC | `MOCK_WORKSPACES` exists, but decision D14 chose individuals for v1. It is a schema-wide change (an `organizations` table and an `org_id` on 14 tables) and should wait for a customer who needs it. |
| Marketplace templates backend | `MOCK_TEMPLATES` already produces the user-visible value (prefilled Create-agent), so a table buys little until users want to publish. |
| Event triggers (Gmail push, Slack events) | Needs Pub/Sub and a verified webhook endpoint; `tasks.trigger` has no `event` variant yet. |
| HubSpot | Lowest-demand connector on the target list. |
| Multi-agent handoffs | No requirement yet; would need a new coordination layer. |
| Public REST API + API keys | `MOCK_API_KEYS` is empty; needs the audit log and rate limiting first. |
| User-supplied MCP server URLs | Directly contradicts the `lib/mcp/servers.ts` allow-list, which is a deliberate trust boundary. Only with a sandboxed, approval-everything mode. |

---

## Priority summary

**P0 (MVP-blocking)**
1. Plan source of truth replacing `MOCK_CURRENT_PLAN_ID` (Phase 1)
2. Per-run token ceiling (Phase 1)
3. Module-level state removal (Phase 1)
4. Sentry (Phase 1)
5. Gmail + MCP live verification (Phase 2)
6. Sandbox egress allow-list and inbound closure (Phase 4)
7. Memory layer 1 (Phase 6)
8. Key rotation, RLS, approval expiry, stable session identity (Phase 10)
9. Privacy policy, terms, Google verification started (Phase 10)

**P1 (shortly after)**
Connector breadth incl. Telegram, per-provider rate limits, browser control, sandbox
quotas and per-run VM attribution, planning and cancellation, BYOK, SSE, cost model,
audit log, billing.

**P2 (later)**
Memory layer 2 and document retrieval, credits, templates backend, teams and RBAC, event
triggers, HubSpot, public API, multi-agent handoffs.
