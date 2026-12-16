# Omnix

**Personal AI agents that run on their own computer.** You describe a job in plain words, connect
the apps it may use, and the agent does it: in chat, or by itself on a schedule. Each agent can have
its own isolated Linux VM, so it can write and run real code on your data instead of guessing. It
asks your approval before anything risky.

Built on free tiers only: Groq for the model, Tavily for search, E2B for VMs, Neon for Postgres,
Inngest for background jobs, Vercel for hosting.

## What an agent can do

| Capability | How |
|---|---|
| **Run code on its own VM** | Python and bash on an isolated E2B desktop VM per agent. Files persist between runs; results come back as downloadable charts and CSVs. You can watch the VM's screen live. |
| **Check its own numbers** | After a run that used code, every number in the reply is matched against what the programs actually printed. Anything unbacked is flagged in the run log and the chat. |
| **Work with your apps** | Gmail (search, read, draft, send), plus Notion and Jira through their official MCP servers, with OAuth per user. |
| **Research the web** | Search with citations, and read pages. |
| **Work on a schedule** | "Every weekday at 9:00…". Background runs land in an Inbox and can be emailed to you. A scheduled task keeps its program in the VM and reuses it. |
| **Ask before acting** | Sending, posting and editing pause for an approval card showing exactly what will happen. Rejecting really stops it. |

Every run is logged step by step (model calls, tool calls, approvals, timings) in the agent's Runs tab.

## How it's built

```mermaid
flowchart LR
    user(["Browser"]) --> app["Next.js app<br/>pages, chat stream, server actions"]
    app --> runner["Agent runner<br/>one loop for chat and tasks"]
    runner --> model["Groq<br/>gpt-oss-120b"]
    runner --> tools["Tools"]
    tools --> vm["E2B VM<br/>one per agent"]
    tools --> gmail["Gmail API"]
    tools --> mcp["MCP servers<br/>Notion, Jira"]
    tools --> search["Tavily"]
    app & runner --> db[("Postgres<br/>Neon + Drizzle")]
    inngest["Inngest<br/>cron, retries, waits"] --> runner
```

- **One agent loop** (`lib/agent/runner.ts`) serves chat and background tasks: same limits, same
  logging, same approvals. Only how it waits for an approval differs: chat pauses and resumes the
  run; a task waits with Inngest's `step.waitForEvent` and carries on.
- **Tools** share one registry: built-in tools (web, Gmail, VM) and tools discovered from a
  connected MCP server at connect time.
- **Tokens never reach the model.** OAuth tokens are AES-GCM encrypted at rest and decrypted
  only inside the tool call that needs them. Nothing secret is ever put inside a VM.

More diagrams (data model, a chat turn, a scheduled task, the VM lifecycle, CI):
[docs/11-diagrams.md](docs/11-diagrams.md).

## Security

An agent reads text that strangers wrote (emails, web pages), so it is built on the assumption
that it will one day be told to misbehave:

- **Exfiltration guard.** An agent that can read a connected account must ask before anything
  leaves for the internet: a page the model chose to fetch, or any code it runs. Only a URL you
  typed yourself goes through without asking.
- **Locked-down VMs.** By default a VM reaches only an allow-list (PyPI, GitHub, Hugging Face,
  Wikipedia, data.gov). A firewall inside it lets in only the live screen, and the agent's user
  has no sudo. Opening a VM to the whole internet is a per-agent switch, and then every program
  needs approval.
- **Approvals by risk.** Reads never ask, writes ask by default, destructive actions always ask,
  whatever the settings say.
- **Limits.** Per-user token budgets (daily and monthly), VM minutes per month, per-run step and
  time ceilings, and a fallback model when the main one's daily quota is spent.
- **Your data.** Delete any chat, download everything as JSON, or delete the account.

Threat model and checklist: [docs/07-security.md](docs/07-security.md).

## Engineering notes

- **70 written decisions** ([docs/09-decisions.md](docs/09-decisions.md)), each with the
  problem, what was measured and what it costs. For example, D65 records why a chat answer
  gets one web lookup on the free tier (288 s down to 8–18 s).
- **Checks against real services.** `npm run verify:*` scripts exercise the database, model
  errors, limits, account deletion and the number check. `verify:vm -- --live` starts a real
  VM and tests the lifecycle, the tools and the network lockdown.
- **CI** on every push: lint, types, build, migrations on a fresh Postgres, and the checks that
  need no secrets.
- **Error tracking** with Sentry when a DSN is set, covering the server, the browser and
  background jobs.

## Run it locally

Needs Node 22+ and a Postgres database (a free [Neon](https://neon.tech) project works).

```bash
npm ci
cp .env.example .env   # then fill it in, see below
npm run db:migrate
npm run dev            # http://localhost:3000
npm run inngest:dev    # in a second terminal, for scheduled tasks
```

In `.env`, the minimum is:

- `DATABASE_URL`, `NEXTAUTH_SECRET` and `TOKEN_ENCRYPTION_KEY` (generate both with
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`)
- one sign-in provider: GitHub or Google OAuth credentials
- `GROQ_API_KEY` ([free](https://console.groq.com/keys)), and `TAVILY_API_KEY`
  ([free](https://app.tavily.com)) for web search
- `E2B_API_KEY` for VMs ([e2b.dev](https://e2b.dev))

Connecting Gmail, Notion and Jira: [docs/README.md](docs/README.md). Deploying to Vercel on free
plans: [docs/13-deploy.md](docs/13-deploy.md). Agents to try, with messages to send:
[docs/12-try-agents.md](docs/12-try-agents.md).

## Stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4 and shadcn/ui · NextAuth ·
Postgres on Neon with Drizzle ORM · Groq through the OpenAI SDK · E2B desktop sandboxes ·
Model Context Protocol · Inngest · Tavily · Resend · Sentry · Vercel.

## Not built yet

Stated plainly, so nothing here reads as a promise:

- **Billing.** Plans and their limits are enforced, but there are no payments.
- **Public Gmail access.** Until Google verifies the app, only listed test users can connect
  Gmail (sign-in works for anyone).
- **Slack.** Its MCP server needs a published or workspace-internal app. The connector is
  written; it is hidden until one exists.
- **Event triggers** ("when a new email arrives"), long-term memory across chats, browser
  control beyond opening a page, team workspaces, and publishing your own templates.

Where each stands, and why: [docs/08-roadmap.md](docs/08-roadmap.md).
