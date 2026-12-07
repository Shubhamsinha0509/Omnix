# Feature gap analysis (audit, 8 December 2026)

Every requirement in the target architecture, mapped to what the repository actually
contains. Read [CURRENT_ARCHITECTURE.md](CURRENT_ARCHITECTURE.md) first.

## Status definitions used here

| Status | Meaning |
|---|---|
| **IMPLEMENTED** | Fully functional, and the behaviour is established by code plus an automated check or a recorded live walk-through. |
| **PARTIAL** | Works, but an important part of the requirement is missing. |
| **UI ONLY** | A screen exists; the backend behind it does not. |
| **MISSING** | No meaningful implementation. |
| **NEEDS REFACTOR** | Exists and works, but the architecture is unsuitable, unsafe, or blocks the next requirement. |
| **UNVERIFIED** | The code is complete and type-checks, but nothing - no test, no script, no recorded walk-through - establishes that it works against the real third party. |

A note on **UNVERIFIED**: this is the single largest category in the integration layer, and
it is not a guess. `docs/08-roadmap.md` says so itself for Gmail ("code that type-checks
rather than code that is known to work"), for MCP ("nobody has signed in at a consent
screen"), for background approvals, and for email delivery. I have taken those statements
at face value because the code confirms the gap: there is no fixture, no recorded
transcript, and no CI job that touches a live provider.

---

## A. Frontend

| Requirement | Status | Evidence | Missing |
|---|---|---|---|
| Next.js | IMPLEMENTED | `next@^16.2.6`, App Router under `app/` | — |
| TypeScript | IMPLEMENTED | strict `tsconfig.json`; `tsc --noEmit` exits 0 | — |
| Tailwind CSS | IMPLEMENTED | Tailwind v4 via `@tailwindcss/postcss` | — |
| shadcn/ui | IMPLEMENTED | 72 files in `components/ui/`, `components.json`, on `@base-ui/react` | — |
| TanStack Query | MISSING | not a dependency | Nothing requires it: data loading is RSC + server actions. **Do not add it** to satisfy the target list. |
| Real-time updates | PARTIAL | Chat is a real NDJSON stream (`lib/agent/events.ts`, `app/api/agents/[id]/chat/route.ts`). Background runs, VM status, inbox and run timelines use `router.refresh()` on a 3 s interval (`components/custom/workspace/AutoRefresh.tsx`) | No push channel. A background task running for four minutes produces ~80 full RSC re-renders per watching tab. Needs SSE (see recommendations). |
| Landing page | IMPLEMENTED | `app/page.tsx` (192 ln) + `components/custom/marketing/Pricing.tsx`, driven by real `lib/pricing.ts` | — |
| Authentication UI | IMPLEMENTED | `app/(auth)/sign-in`, `sign-up`, `components/custom/auth/AuthCard.tsx` | — |
| Dashboard | IMPLEMENTED | `app/workspace/page.tsx` - greeting, composer, agents grid, recent chats | — |
| Agent creation | IMPLEMENTED | `app/workspace/create-agent/page.tsx`, `CreateAgentForm.tsx`, `createAgent()` in `app/workspace/actions.ts` with server-side re-validation | — |
| Agent workspace | IMPLEMENTED | `app/workspace/agent/[id]/page.tsx` + `AgentChat.tsx` (910 ln), `ChatRunPanel.tsx`, `AgentConfigPanel.tsx` | — |
| Integration marketplace | PARTIAL | `app/workspace/integrations/page.tsx` + `Connections.tsx` are real for Gmail/Notion/Jira/Slack. Four further tiles are `MOCK_INTEGRATIONS` (Drive, Calendar, GitHub, Discord) | Real connectors for the mocked tiles. |
| Task execution history | IMPLEMENTED | `agent/[id]/runs/page.tsx`, `runs/[runId]/page.tsx`, `RunTimeline.tsx`, backed by `runs` + `run_steps` | — |
| Agent configuration | IMPLEMENTED | `AgentConfigPanel.tsx` (4 tabs), `AgentTools.tsx`, `AgentSchedule.tsx`, `AgentSettings.tsx`, `VmSetting.tsx` | — |
| Memory management | MISSING | No screen, no table, no code | See section F. |
| Usage and billing | PARTIAL | `app/workspace/usage/page.tsx`: token and per-agent usage are **real** (`lib/usage.ts` from the run log). Plan, upgrade button and invoices are `MOCK_CURRENT_PLAN_ID` / `MOCK_INVOICES` behind a `ComingSoonButton` | Everything payment-related. |
| Account settings | PARTIAL | `app/workspace/settings/page.tsx`: profile name, data export, delete account are real (`lib/account.ts`, `lib/export.ts`). API keys and notification preferences are `MOCK_API_KEYS` / `MOCK_NOTIFICATION_PREFS`, rendered disabled | API keys, notification preferences. |

### Agent workspace sub-requirements

| Requirement | Status | Evidence |
|---|---|---|
| Chat interface | IMPLEMENTED | `AgentChat.tsx`, streaming + Markdown + citations |
| Task submission | IMPLEMENTED | composer, plus `AgentTasks.tsx` (631 ln) for saved tasks |
| Live execution progress | IMPLEMENTED | `activity` events per tool call, rendered live during a chat turn |
| Activity logs | IMPLEMENTED | `RunTimeline.tsx` over `run_steps`; `ChatRunPanel.tsx` shows the saved run beside the chat |
| Connected tools | IMPLEMENTED | `AgentTools.tsx` grouped by provider, from `listToolSettings()` |
| Agent status | IMPLEMENTED | `RunStatus.tsx`, `StatusBadge.tsx` |
| VM status | IMPLEMENTED | `VmCard.tsx` (755 ln): status, uptime, live CPU/memory/disk from E2B metrics, live screen iframe |
| Pause / resume / terminate | IMPLEMENTED | `app/workspace/agent/[id]/vm/actions.ts`: `startVm`, `pauseVm`, `stopVm`, each rate-limited and ownership-checked |
| Execution history | IMPLEMENTED | Runs tab |

**Frontend verdict:** the strongest part of the codebase. It follows `design/reference/*.html`
as instructed by `CLAUDE.md`, and the mocks are honestly labelled with `TODO(backend)`
markers in `lib/mock-data.ts`.

---

## B. Backend and API

| Requirement | Status | Evidence | Missing |
|---|---|---|---|
| Node.js + TypeScript | IMPLEMENTED | — | — |
| NestJS or equivalent structured backend | NOT APPLICABLE | Next.js route handlers + server actions + a layered `lib/` with clear seams (`lib/tools` front door in `index.ts`, `lib/integrations/connections.ts` as the only token accessor) | The existing structure is genuinely layered and supports the requirements. **Do not port to NestJS.** |
| PostgreSQL | IMPLEMENTED | `db/index.ts`, `postgres.js` | — |
| ORM | IMPLEMENTED | Drizzle + generated migrations in `drizzle/` | — |
| Redis | MISSING | Rate limits are Postgres (`lib/rate-limit.ts`), by a documented decision | Only needed if/when SSE fan-out or cross-instance pub/sub arrives. |
| REST APIs | PARTIAL | 9 route handlers. Most mutations are **server actions**, not REST | No programmatic/public API, no OpenAPI, no API-key auth. Blocks `MOCK_API_KEYS` and any external integration of Omnix itself. |
| WebSockets | MISSING | — | See A/real-time. |
| User management | PARTIAL | `users` table, upsert on sign-in, profile name update, export, delete account (`lib/account.ts`) | No email verification, no MFA, no admin view, no user suspension, no teams/invites. |
| Agent CRUD | IMPLEMENTED | `app/workspace/actions.ts` - create/update/delete, UUID validation, ownership checks, server-side length re-validation, VM destroyed before agent delete | No agent-count limit enforced (plan says 2/10/50; nothing checks it). |
| Task management | IMPLEMENTED | `lib/tasks.ts` (307 ln), `app/workspace/agent/[id]/tasks/actions.ts`; `TASK_LIMITS.maxPerAgent = 20` enforced | `trigger: "event"` exists in the `runs` enum but not in `tasks`; no event triggers. |
| Agent configuration | IMPLEMENTED | `agents.instructions` becomes the system prompt via `buildSystemPrompt()`; `agent_tools` per-tool grants | No per-agent model override, no per-agent temperature/limits. |
| Integration management | PARTIAL | `lib/integrations/connections.ts`, `lib/mcp/*`, connect + disconnect + revoke | Only Gmail + 3 MCP servers; see section E. |
| Credential references | IMPLEMENTED | Tools receive a `ToolAuth` handle (`lib/integrations/access.ts`), never a token. `openConnection` is called per tool call so a token is not held between steps | — |
| Execution management | IMPLEMENTED | `runs` / `run_steps` state machine, `lib/agent/runs.ts`, `closeStaleRuns()` sweep | No user-facing "cancel this background run" (chat has Stop; a task run cannot be aborted - `lib/inngest/tasks.ts` passes a never-aborted signal, by comment, deliberately). |
| Scheduling | IMPLEMENTED | `lib/schedule/cron.ts` (384 ln, DST-correct, 44 recorded cases) + `task-scheduler` cron `*/5` + claim-once semantics | 5-minute granularity (a free-plan compromise, D62); no event/webhook triggers. |
| Usage tracking | PARTIAL | `lib/usage.ts` (tokens + web searches per month, per agent), `lib/vm-usage.ts` (VM seconds per stretch and per month) | Not attributed per run for VM time (roadmap Phase 6 open item); no per-task cost; no integration-call metering. |
| Billing | MISSING | No payment code anywhere | Everything. |
| Audit logs | IMPLEMENTED | `run_steps` is a complete per-step audit trail with redaction on write and 30-day payload retention | No **security** audit log: sign-ins, connection grants/revocations, plan changes and account deletions are not recorded anywhere durable (only `console.error`). |

---

## C. AI agent orchestration

This is the most mature part of the backend. `lib/agent/runner.ts` is 1,576 lines of
hand-written, heavily commented orchestration.

| Requirement | Status | Evidence | Limitations |
|---|---|---|---|
| Natural-language task interpretation | IMPLEMENTED | `buildSystemPrompt()` in `lib/ai.ts`; free-text prompt from chat or `tasks.prompt` | — |
| Agent planning | PARTIAL | No explicit plan step or plan artifact. Planning is implicit in the model's tool-calling loop, nudged by prompt rules (`TOOL_RULES`, `vmRules`) telling it how many turns it has | No stored plan, no re-planning on failure, no plan shown to the user. For a 25-turn task this is a real weakness: the user cannot see what the agent intends before it acts. |
| Multi-step execution | IMPLEMENTED | `drive()` loop, 15 chat / 25 background iterations, 30 tool calls per run | — |
| Tool selection | IMPLEMENTED | `resolveAgentTools()` in `lib/tools/selection.ts` - per-agent grants, connection binding, availability checks, risk floor | — |
| Structured tool calling | IMPLEMENTED | OpenAI function-calling wire format; `buildModelTools()`; fragment stitching in `streamTurn()`; `toWireName()` dot/underscore mapping | — |
| Execution state management | IMPLEMENTED | Two strategies behind one `Durability` interface (`lib/agent/durability.ts`): inline for chat, Inngest `step.run` for background. `Spent` carried across an approval so limits stay honest | — |
| Observation / feedback loops | IMPLEMENTED | Tool results are fed back as `tool` messages; errors are returned to the model as `{error}` so it can recover rather than the run dying | — |
| Error recovery | IMPLEMENTED | Four distinct recovery paths: tool-slip retry with an "only these tools" reminder; native-tool refusal fallback (capability vs. transient); daily-limit model fallback; per-tool timeout returning an error message instead of throwing | `nativeToolsBlocked` is module-level mutable state - see RISKS R-04. |
| Context management | IMPLEMENTED | `fitToBudget()` / `flattenToolHistory()` in `lib/agent/context-budget.ts`; 20,000-char tool-output trimming with a `truncated` flag; 40-message history window | Trimming is character/token-estimate based, not semantic; no summarisation of dropped turns. |
| Persistent agent instructions | IMPLEMENTED | `agents.instructions`, max 1,000 chars | 1,000 characters is tight for the "Sales Assistant" example in the product vision. |
| Configurable model providers | IMPLEMENTED | `lib/ai.ts` - Groq and OpenRouter, both on the OpenAI wire format; `AI_PROVIDER`, `AI_MODEL`, `AI_FALLBACK_MODEL`, `AI_REQUEST_TOKENS`, `AI_REASONING_EFFORT` | **Server-wide only.** There is no per-user or per-agent model choice, and no BYOK. `verify:model` covers this logic (248 ln). |
| Execution budgets and limits | IMPLEMENTED | `LIMITS` (iterations, tool calls, tool timeout, output chars, time reserve), `chatWebLookupLimit`, `TASK_LIMITS.maxRunsPerDay`, `tokenBudget()`, `vmBudget()` | Token budget is checked **before** a run and written **after** it, so one run can overshoot without limit. See RISKS R-06. |
| LangGraph / LangChain / Vercel AI SDK | MISSING, by design | — | The hand-written loop does everything these would, with provider quirks (Groq's `x_groq` usage, mid-stream tool-slip errors, OpenRouter annotations) handled explicitly. **Introducing a framework now would be a regression.** |

**Orchestration verdict: IMPLEMENTED with a planning gap.** The loop is production-grade in
its handling of failure. What it lacks is an explicit, inspectable plan - which matters for
the trust story, not for correctness.

---

## D. Private agent execution environments

| Requirement | Status | Evidence | Gap |
|---|---|---|---|
| Sandbox / VM provisioning | IMPLEMENTED | `startSandbox()` in `lib/sandbox/index.ts`; E2B Desktop. Recorded live walk 2026-11-24: start in ~8.5 s, 20 checks via `verify:vm --live` | — |
| Agent-to-sandbox mapping | IMPLEMENTED | `sandboxes.agent_id` is the primary key - exactly one VM per agent | — |
| Filesystem isolation | IMPLEMENTED | Separate E2B sandbox per agent; `homePath()` confines every path to `/home/user` and refuses `..` and absolute escapes | Isolation rests entirely on E2B's own boundary. |
| Process execution | IMPLEMENTED | `sandbox.run_code` (python3, bash), 90 s inner timeout, 60 s tool timeout to cover VM start | No Node.js in the image (documented in the prompt). |
| Browser automation | PARTIAL | `sandbox.open_browser` opens a URL in the VM's desktop browser and the user can watch it | **There is no programmatic browser control** - no click, type, screenshot-to-model, or DOM extraction. The agent can open a page but cannot act on it. Playwright is a devDependency used only by `scripts/compare*.ts`. This is the biggest functional gap in section D. |
| Terminal access | PARTIAL | `bash` via `sandbox.run_code`; a terminal window is shown on the VM screen for the user to watch | No interactive terminal for the user (no attach/exec from the UI). |
| Resource limits | PARTIAL | Time-bounded (idle pause at 10 min, capped by remaining monthly allowance); `getSandboxStats` reports CPU/memory/disk | **No CPU, memory or disk quota is set.** `Sandbox.create` passes `timeoutMs`, `lifecycle`, `metadata`, `resolution`, `network` - no resource caps. |
| Network restrictions | MISSING | `network: { allowPublicTraffic: true }` in `lib/sandbox/index.ts` | No egress allow-list at all. The VM has unrestricted outbound internet, **and** its own exposed ports accept inbound traffic without E2B's traffic token (a deliberate trade for the live-screen iframe, decision D51). See RISKS R-01 and R-02. The roadmap's own Phase 6 spike item "network allow-lists ... still open" is unresolved. |
| Start / stop / resume | IMPLEMENTED | `startSandbox` (start or resume), `pauseSandbox`, `stopSandbox`, `destroySandbox`; claim-based state machine with 2-minute stale-claim takeover | — |
| Persistent filesystem | IMPLEMENTED | E2B pause keeps disk **and** memory; `/home/user` survives between runs and chats; a per-task folder (`taskFolder()`) gives each scheduled task its own memory | Stop deletes everything (correct, and the UI distinguishes Stop from Delete). |
| Snapshot and recovery | PARTIAL | E2B's pause/resume is the only snapshot. `Sandbox.getInfo` reconciles drift; `SandboxNotFoundError` resets the row | No user-triggered snapshot, no named restore points, no backup of VM contents. A VM lost on E2B's side means the agent's accumulated task memory is gone with no recovery path. |
| Sandbox lifecycle management | IMPLEMENTED | Idle auto-pause; `enforceVmCaps()` in the 10-minute sweep; `destroySandbox` on agent delete and account delete (correct ordering in `lib/account.ts`, because E2B keeps a paused VM forever) | — |

### The two-path architectural principle

**The target principle is satisfied, and well.** `ToolDefinition.runsIn` is `"server"` or
`"sandbox"` (`lib/tools/types.ts`). Gmail, web search, web fetch, time and every MCP tool
run server-side through the tool gateway and never touch a VM; only `sandbox.*` tools start
one. VM tools are off by default for every agent (`defaultEnabled()` returns false for
`runsIn === "sandbox"`, because starting a VM costs money) and are not even offered when
`E2B_API_KEY` is unset. This is the cleanest architectural decision in the codebase.

---

## E. Integrations and tool marketplace

### Coverage against the target list

| Target integration | Status | Evidence |
|---|---|---|
| Gmail | UNVERIFIED | Fully built: `lib/integrations/gmail.ts` (439 ln), `lib/tools/gmail.ts` (382 ln), 4 tools, own OAuth flow, refresh, revocation, header-injection guard on recipients. **Never run against a live mailbox** (`docs/08-roadmap.md` Phase 3, explicit). |
| Notion | UNVERIFIED | Via MCP, dynamic registration, 20 reviewed read-only tool names. Discovery and registration confirmed live 2026-11-22; no consent screen ever completed, so no `tools/call` has happened. |
| Jira | UNVERIFIED | Same, 7 narrowed scopes out of Atlassian's ~40, 26 reviewed read-only names. |
| Slack | MISSING (blocked) | Allow-list entry, scopes and connect flow built; `readOnlyTools` deliberately empty. Cannot be connected: Slack's MCP server has no dynamic client registration and requires a Marketplace-published or workspace-internal app with admin approval (decision D48). |
| Telegram | MISSING | Named in the product-vision example; no code at all. |
| Google Calendar | UI ONLY | A tile in `MOCK_INTEGRATIONS`. |
| Google Drive | UI ONLY | A tile in `MOCK_INTEGRATIONS`. |
| GitHub | UI ONLY | A tile in `MOCK_INTEGRATIONS` (GitHub is used for sign-in, which is unrelated). |
| HubSpot | MISSING | No code, not even a tile. |

**3 of 9 target integrations are built, 0 of 9 are proven working end to end.** Note that
the product-vision example ("Gmail, Notion, Slack, Telegram") is not currently achievable:
two of those four cannot be connected.

### Mechanism requirements

| Requirement | Status | Evidence | Gap |
|---|---|---|---|
| OAuth connection flows | IMPLEMENTED (code) / UNVERIFIED (live) | Gmail: `oauth-state.ts` signed state + one-time nonce cookie + constant-time compare. MCP: RFC 9728 discovery, dynamic registration per issuer, PKCE S256, RFC 8707 `resource`, RFC 9207 issuer check, single-use flow rows. This is textbook-correct and better than most production implementations | No live code exchange has ever been performed. |
| Integration authentication | IMPLEMENTED | `ToolAuth` handle; `freshToken()` refreshes on expiry and distinguishes permanent revocation from a network blip | Only Gmail has a refresh implementation in `refreshProviderToken()`; MCP refresh lives in `lib/mcp` and is untested. |
| Credential storage | IMPLEMENTED | AES-256-GCM, versioned `v1:` prefix, AAD-bound to owner+provider, strict 32-byte key validation, error thrown on use not import | Single static key in `TOKEN_ENCRYPTION_KEY`; no envelope encryption, no KMS, no key rotation path. See RISKS R-08. |
| Tool registration | IMPLEMENTED | `TOOLS` map in `lib/tools/registry.ts` - "adding a tool means adding it here and nowhere else" | Built-in tools are a compile-time constant; there is no runtime/DB-driven tool registration. Fine for now. |
| Tool discovery | IMPLEMENTED | `toolsForUser()` merges built-ins with per-connection MCP tools from `mcp_tool_cache`; refreshed hourly by `mcp-tool-sweep`, on connect, and by a manual "Refresh tools" button | — |
| Tool permissions | IMPLEMENTED | `agent_tools` (enabled / connection / approval) plus the non-overridable risk floor; MCP tools are writes unless hand-reviewed read-only | — |
| API execution | IMPLEMENTED (code) | Per-tool `execute()` under a timeout; MCP `tools/call` in `lib/mcp/client.ts` | — |
| Error handling | IMPLEMENTED | Errors are returned to the model as data, surfaced in the UI as an `activity` error, logged as a `tool_result` step, and mapped to user-readable messages (`lib/agent/errors.ts`, Gmail scope/429 cases) | — |
| Rate limiting | PARTIAL | Omnix's own per-user limits exist (`lib/rate-limit.ts`). Provider 429s are surfaced as readable errors | **No per-provider rate limiting or backoff.** Nothing stops 10 agents hammering one Notion workspace until the server rate-limits the shared OAuth client. |
| Integration disconnection | IMPLEMENTED | `app/workspace/integrations/actions.ts`; revokes at Google and at MCP servers that publish a revocation endpoint; `agent_tools.connection_id` becomes null rather than the grant vanishing, so the UI can say "needs reconnecting" | — |
| Per-agent integration access | IMPLEMENTED | `agent_tools.connection_id` binds a tool on one agent to one account; a grant naming a disconnected or foreign-provider connection is treated as no grant | — |
| Unified tool registry | IMPLEMENTED | **Yes.** This is the answer to the explicit question in the target brief: integrations are *not* implemented independently. Everything - built-in, Gmail, sandbox, MCP - is an `AnyTool` resolved through one `resolveAgentTools()` and executed through one `executeCall()`/`callTool()` path | — |
| Composio / Nango / Pipedream | MISSING, by design | — | The MCP-first approach (decision D46/D47) is a reasonable alternative and avoids a middleman holding user tokens. |

---

## F. Agent memory

| Requirement | Status | Evidence |
|---|---|---|
| Agent-specific memory | PARTIAL | Only two real mechanisms: (1) `agents.instructions` - static, user-written, 1,000 chars; (2) the agent's VM filesystem under `/home/user`, which persists across runs, with a per-task folder and explicit prompt instructions to read last run's state and report only what is new (`vmRules()` in `lib/ai.ts`). Mechanism (2) is genuinely clever but requires a VM, which costs money and is off by default. |
| Working memory | PARTIAL | The in-run `messages` array plus `fitToBudget` trimming. Nothing survives a run except the conversation transcript. |
| Long-term memory | MISSING | No `agent_memories` table. `docs/03-data-model.md` line 103 sketches one; no code exists. Explicitly listed as an unstarted Phase 7 item. |
| Task history | IMPLEMENTED | `runs` + `run_steps`, queryable per agent and per task, with the Runs tab over it. Payloads blanked after 30 days by design (D43). |
| User preferences | MISSING | `MOCK_NOTIFICATION_PREFS` only. Nothing is stored, and nothing is injected into a prompt. |
| Semantic search | MISSING | No embeddings, no pgvector, no similarity query anywhere. |
| Document retrieval | MISSING | No document store, no ingestion, no chunking. `shared_files` is one-directional (VM to user). |
| Memory isolation between agents | IMPLEMENTED *for what exists* | Conversations are per agent; a VM is per agent; `run_steps` are per run. Nothing is shared across agents, so there is nothing to leak - but that is also why there is no cross-conversation memory. |

**Memory verdict:** this is the **largest single gap against the product vision**. "Maintain
persistent agent memory" is a headline promise; what exists is a static instruction field
and a filesystem the agent has to be told to use. A user chatting with the same agent in two
different conversations gets no continuity at all.

---

## G. Background tasks and scheduling

| Requirement | Status | Evidence |
|---|---|---|
| Asynchronous task execution | IMPLEMENTED | `agent-task-run` in `lib/inngest/tasks.ts` |
| Background workers | IMPLEMENTED | Inngest Cloud drives `app/api/inngest`; the "worker" is the same deployment, invoked per step |
| Task queues | IMPLEMENTED | Inngest's own queue; `concurrency: { key: "event.data.taskId", limit: 1 }` so a task cannot overlap itself |
| Scheduled tasks | IMPLEMENTED | `task-scheduler`, cron `*/5`, claim-once, idempotent event ids. Walked live 2026-11-20 with 31 recorded database checks |
| Recurring tasks | IMPLEMENTED | Five-field cron read in the user's IANA timezone, DST-correct; 44 recorded cron cases including both New York DST edges |
| Retry mechanisms | IMPLEMENTED | `retries: 2` on `agent-task-run`, `retries: 1` on sweeps; the OpenAI SDK retries 2-4 times internally; tool-slip and native-tool retries in the runner. **Inngest's own retry path has never been forced** (roadmap, explicit) |
| Timeout handling | IMPLEMENTED | Per-tool timeouts, a per-request deadline for chat turns (`verify:deadline` covers it), `maxDuration` per route, E2B's own idle timer |
| Workflow persistence | IMPLEMENTED | Every model call, tool call, approval and decision is an Inngest step; the `load-task` snapshot is memoised so a task paused or deleted mid-flight cannot abandon a run half way (the comment explaining this is one of the better pieces of reasoning in the repository) |
| Failure recovery | IMPLEMENTED | `closeStaleRuns()` every 10 minutes closes runs whose worker is gone; delivery failures fall back from email to the in-app inbox; a failed run notifies the user |
| Human approval and task resumption | IMPLEMENTED (code) / UNVERIFIED (live) | `awaitApproval` loops 24 x (read row -> `waitForEvent` 1 h), row-authoritative so a lost event costs an hour. The row-level state machine has 13 recorded checks. **Nobody has ever answered an approval card and watched a background run carry on** (roadmap, explicit) |
| Temporal / BullMQ / Trigger.dev | MISSING, by design | Inngest covers the requirement. **Do not swap it.** |

**One confirmed design consequence worth stating plainly:** a background run parked on a
24-hour approval holds its task's concurrency slot for the whole 24 hours. The comment in
`lib/inngest/tasks.ts` acknowledges this as deliberate. For a daily task, one unanswered
approval silently skips the next day's run.

---

## H. Security

| Requirement | Status | Evidence | Gap |
|---|---|---|---|
| Authentication | IMPLEMENTED | NextAuth JWT, GitHub + Google, no fallback secret (the app refuses to run without `NEXTAUTH_SECRET`) | No MFA; no email verification; sessions cannot be revoked (acknowledged in `lib/auth.ts`). |
| Authorization | IMPLEMENTED | `getCurrentUser()` + `getOwnedAgent()` on every route and action; ownership-scoped `WHERE` clauses in every sandbox and connection write. `verify:data` asserts another user's data never appears in an export | — |
| Role-based access control | MISSING | No role column, no permission model | Not needed for single-user; **required** before teams. |
| Tenant isolation | PARTIAL | Row-level isolation via `user_id` is applied consistently and I found no query missing it. But isolation is enforced **in application code only** - there is no Postgres RLS, and `users.id` is a guessable `serial` integer | One missing `eq(..., userId)` in a future query is a cross-tenant data leak with nothing behind it to catch the mistake. |
| OAuth token encryption | IMPLEMENTED | AES-256-GCM + AAD binding (`lib/crypto.ts`); `verify:mcp` asserts a secret will not decrypt under another issuer's AAD | Single static key, no rotation. |
| Secret management | PARTIAL | Environment variables; nothing from `process.env` reaches a VM; `redact()` scrubs step payloads | No secret manager, no rotation procedure, no startup validation of the full environment set. |
| API key protection | NOT APPLICABLE / MISSING | There is no Omnix API key feature yet (`MOCK_API_KEYS` is empty) | Needed when the public API arrives. |
| Sandbox isolation | PARTIAL | One E2B sandbox per agent; nothing secret inside; paths confined | No network restriction, no resource quota. See section D. |
| Network restrictions | MISSING | `allowPublicTraffic: true`; unrestricted outbound | See RISKS R-01, R-02. |
| Audit logs | PARTIAL | `run_steps` is an excellent **agent-action** audit log with redaction | No **security-event** log: sign-ins, token grants, revocations, exports, account deletions and plan changes leave no durable trace. |
| Execution limits | IMPLEMENTED | See section C | Token budget is post-hoc. |
| Human approval mechanisms | IMPLEMENTED | Approval table, stored-payload execution, re-validation at decision time, claim-once, non-overridable risk floor, egress guard, cards showing real argument values rather than the agent's description of them | The chat pause stores the entire model conversation in `approvals.resume`; see RISKS R-05. |

### The critical requirement

> *Never expose raw OAuth credentials or API keys to an unrestricted agent or store them as
> plaintext inside agent VMs.*

**This requirement is met, and it is met deliberately and demonstrably.** Evidence:

- Tokens exist in plaintext only inside `openConnection()`'s closure, decrypted at the
  moment of a single request (`lib/integrations/access.ts`).
- A tool receives a `ToolAuth` with a `token()` function, never a token value
  (`lib/tools/types.ts`).
- `Sandbox.create` passes **no** `envs`; `metadata` is `{ agentId }` only. Grep confirms no
  code path writes a credential into a VM.
- `logStep` redacts by key pattern and scrubs URL userinfo and sensitive query parameters
  before anything is written.
- `verify:data` asserts that known token sentinels never appear in a user data export.

---

## I. Monitoring and observability

| Requirement | Status | Evidence | Gap |
|---|---|---|---|
| Execution logs | IMPLEMENTED | `run_steps`, every step typed and ordered | — |
| Tool call logs | IMPLEMENTED | `tool_call` + `tool_result` steps with redacted args and output | — |
| Agent activity tracking | IMPLEMENTED | Runs tab, run panel, live `activity` events | — |
| Error reporting | PARTIAL | Errors are logged as `error` steps and shown to the user; server-side it is `console.error` (48 sites) | **No error aggregation.** In production on Vercel these are log lines nobody is watching. No Sentry, no alerting, no error budget. |
| Model usage | IMPLEMENTED | `runs.input_tokens` / `output_tokens`; the fallback model is recorded on the step when used | No per-model breakdown in the UI. |
| Token consumption | IMPLEMENTED | `lib/usage.ts`, sidebar meter, usage page | — |
| Sandbox metrics | PARTIAL | `getSandboxStats()` reads live CPU/memory/disk from E2B for the card; `vm_usage` records seconds per stretch | Metrics are **not stored** - they are read for display only. No history, no per-run attribution (roadmap Phase 6 open item). |
| Real-time execution updates | PARTIAL | Real for chat (NDJSON); 3-second polling everywhere else | See section A. |
| Cost per task | MISSING | Tokens and VM seconds are recorded but never priced. `lib/pricing.ts` has plan prices, not unit costs; its own header says the numbers "still have to be checked against what they cost us" | No cost model at all. This blocks usage-based billing entirely. |
| User-facing activity history | IMPLEMENTED | Runs tab + Inbox | — |
| OpenTelemetry / Langfuse / Sentry / Grafana | MISSING | — | Sentry (or equivalent) is the single highest-value addition here. |

---

## J. Billing and usage metering

| Requirement | Status | Evidence |
|---|---|---|
| Credit system | MISSING | — |
| Prepaid balances | MISSING | — |
| Token usage tracking | IMPLEMENTED | `lib/usage.ts`, `lib/token-budget.ts` - month plus rolling 24 h, enforced before every chat message and every background run |
| Sandbox runtime tracking | IMPLEMENTED | `vm_usage` per stretch; `vmSecondsThisMonth` includes VMs running right now via a SQL `extract(epoch ...)` on `running_since` |
| Integration usage | MISSING | MCP and Gmail calls are logged as steps but never counted or metered |
| Execution budgets | PARTIAL | Token budget, VM budget, 50 background runs/day, runner `LIMITS` |
| Cost calculation | MISSING | No unit costs, no cost field anywhere |
| Subscription management | MISSING | — |
| Payment integration | MISSING | No Stripe, no Razorpay |
| Usage limits | PARTIAL | Tokens and VM minutes **are** enforced. Agent count, scheduled-task count and web searches per month are displayed in `lib/pricing.ts` allowances but nothing checks them |
| Automatic execution termination when limits exceeded | IMPLEMENTED *for VM time* | `getSandbox()` pauses a running VM over the cap; `startSandbox` refuses; every VM tool call re-checks; `enforceVmCaps()` sweeps every 10 minutes; E2B's `timeoutMs` is shortened to whatever is left of the allowance so a VM physically cannot outrun the plan. This is the best-engineered limit in the codebase |
| BYOK | MISSING | Keys are server-wide environment variables; there is no per-user key storage or routing |
| Stripe / Razorpay | MISSING | — |

### The one thing that undermines all of the above

`MOCK_CURRENT_PLAN_ID` (a hard-coded `"free"` in `lib/mock-data.ts`) is imported directly
into **two enforcement paths**:

- `lib/token-budget.ts` -> `getPlan(MOCK_CURRENT_PLAN_ID).allowances.tokensPerMonth`
- `lib/vm-usage.ts` -> `vmAllowanceSeconds()` ignores its `_userId` argument entirely

So the metering and enforcement machinery is real and well built, but **every user is
permanently on the Free plan and there is no way to change that**. A paying customer cannot
be given more. This is a one-table, one-column fix (see the roadmap), not a rewrite - but
until it is done, nothing can be sold.

---

## Summary matrix

| Module | Requirement | Status | Existing implementation | Missing work | Priority |
|---|---|---|---|---|---|
| Frontend | Screens and shell | IMPLEMENTED | `app/workspace/*`, 72 shadcn primitives | Memory screen | P1 |
| Frontend | Real-time updates | PARTIAL | NDJSON for chat; 3 s polling elsewhere | SSE channel for runs/VM/inbox | P1 |
| Frontend | Marketplace | UI ONLY | `MOCK_TEMPLATES` | `agent_templates` table + install flow | P2 |
| Frontend | Workspaces | UI ONLY | `MOCK_WORKSPACES` | Teams - out of MVP scope | P2 |
| Backend | Agent / task / tool CRUD | IMPLEMENTED | server actions + `lib/*` | Agent-count enforcement | P1 |
| Backend | REST API + API keys | MISSING | — | Public API, key auth, OpenAPI | P2 |
| Backend | Security audit log | MISSING | — | `audit_events` table + writes | P1 |
| Orchestration | Model-tool loop | IMPLEMENTED | `lib/agent/runner.ts` | — | — |
| Orchestration | Explicit planning | PARTIAL | implicit in the loop | Plan step + plan artifact + UI | P1 |
| Orchestration | Per-user/agent model + BYOK | MISSING | server-wide env only | `user_settings` + key vault + routing | P1 |
| Sandbox | Lifecycle, filesystem, code | IMPLEMENTED | `lib/sandbox`, `lib/tools/sandbox.ts` | — | — |
| Sandbox | Programmatic browser control | PARTIAL | open-URL only | click/type/screenshot/extract tools | P0 |
| Sandbox | Network restrictions | MISSING | `allowPublicTraffic: true` | Egress allow-list, inbound token, resource quotas | P0 |
| Sandbox | Provider abstraction | NEEDS REFACTOR | E2B types leak into `lib/tools/sandbox.ts` | `SandboxProvider` interface | P1 |
| Integrations | Unified tool registry | IMPLEMENTED | `lib/tools/registry.ts` + MCP | — | — |
| Integrations | Gmail | UNVERIFIED | complete code | one live walk-through | P0 |
| Integrations | Notion / Jira | UNVERIFIED | complete code | one live walk-through | P0 |
| Integrations | Slack | MISSING (blocked) | built, unconnectable | a Slack app + admin approval | P1 |
| Integrations | Telegram | MISSING | — | bot-token connector (no OAuth needed - cheapest win on the list) | P1 |
| Integrations | Calendar / Drive / GitHub | UI ONLY | mock tiles | real connectors | P1 |
| Integrations | HubSpot | MISSING | — | connector | P2 |
| Integrations | Per-provider rate limiting | MISSING | — | provider-scoped limiter | P1 |
| Memory | Task history | IMPLEMENTED | `runs` / `run_steps` | — | — |
| Memory | Long-term / semantic / preferences | MISSING | VM filesystem only | `agent_memories` + pgvector + write/recall hooks | P0 |
| Background | Queue, cron, durability, retries | IMPLEMENTED | Inngest + `lib/schedule/cron.ts` | force a retry once | P1 |
| Background | Event triggers | MISSING | `tasks.trigger` has no `event` | webhook ingress + Gmail push | P2 |
| Background | Cancel a running task | MISSING | signal never aborted, by design | cancel event + abort path | P1 |
| Security | Authn / authz / encryption / approvals | IMPLEMENTED | see section H | — | — |
| Security | RBAC + tenant isolation in DB | PARTIAL / MISSING | app-level only | RLS; RBAC only with teams | P1 / P2 |
| Security | Key rotation | MISSING | single static key | envelope encryption + rotation script | P1 |
| Observability | In-app run logs | IMPLEMENTED | `run_steps` | — | — |
| Observability | Error aggregation | MISSING | `console.error` | Sentry | P0 |
| Observability | Cost per task | MISSING | — | unit-cost table + per-run cost | P1 |
| Billing | Metering (tokens, VM) | IMPLEMENTED | `lib/usage.ts`, `lib/vm-usage.ts` | — | — |
| Billing | Plan source of truth | NEEDS REFACTOR | `MOCK_CURRENT_PLAN_ID` wired into enforcement | `subscriptions` table + `planFor(userId)` | P0 |
| Billing | Payments / credits / invoices | MISSING | — | Stripe or Razorpay, webhooks, portal | P1 |
