# Deploying to Vercel

How to put Omnix online on free plans: Vercel Hobby, Neon, Inngest, Groq, Tavily and E2B.
Checked against the code on 4 December 2026; `npm run build` passes.

## What was checked

| Area | Finding |
|---|---|
| Build | `npm run build` succeeds; every route compiles. |
| Time limits | The chat, approval, export and Inngest routes ask for 300 s (`maxDuration`). Vercel Hobby allows exactly 300 s with Fluid Compute ([limits](https://vercel.com/docs/functions/limits)). |
| Database | `DATABASE_URL` uses Neon's pooled host (`-pooler`) and `prepare: false`, which is what serverless functions need. |
| Background jobs | In production `/api/inngest` refuses to run without `INNGEST_SIGNING_KEY` and `INNGEST_EVENT_KEY` (D57), and says so in the log. |
| URLs | Nothing is hard-wired to localhost except a fallback used when `NEXT_PUBLIC_APP_URL` is missing, so that variable is **required**. |
| Email | Optional. Without `RESEND_API_KEY` and `EMAIL_FROM`, results go to the Inbox only. |

## Decide first: a separate database for production

**Use a separate database (a Neon branch) for the live site.** If the laptop and the live site
share one database, then whenever `npm run inngest:dev` runs locally, both schedulers pick up the
same due tasks and **every scheduled task runs twice**: twice the AI tokens, two Inbox messages.
Local experiments would also show up on the live site.

A Neon branch is free and copies everything (tables, users, agents) at the moment it's made.

## Steps

### 1. Database: a production branch on Neon

1. Neon console → your project → **Branches** → **Create branch**, named `production`, from `main`.
2. Open the branch → **Connect** → turn **Connection pooling on** → copy the connection string.
   This becomes `DATABASE_URL` on Vercel. It should contain `-pooler` and `sslmode=require`.
3. Later schema changes: run `npm run db:migrate` with `DATABASE_URL` pointed at this branch.

### 2. Vercel: create the project

1. vercel.com → **Add New → Project** → import the GitHub repo `Omnix`. Framework: Next.js
   (detected). Leave the build settings alone.
2. Add the environment variables from the table below. Leave the two URL variables for step 3.
3. **Deploy.** Note the address it gets, e.g. `https://omnix-xxxx.vercel.app`.
4. **Settings → Functions → Function Region:** Washington, D.C. (`iad1`), the default. It's the
   closest region to the Neon database (US East, Ohio) and E2B. Every database call is a round
   trip, so this is what makes the live site faster than the laptop in India.

### 3. Tell the app its own address

Set both to the address from step 2 (no trailing slash), then **Redeploy**:

- `NEXT_PUBLIC_APP_URL=https://omnix-xxxx.vercel.app`
- `NEXTAUTH_URL=https://omnix-xxxx.vercel.app`

`NEXT_PUBLIC_*` values are baked in at build time, which is why a redeploy is needed.

### 4. Sign-in: GitHub

A GitHub OAuth app has **one** callback URL, so the live site needs its own app.

1. github.com → Settings → Developer settings → **OAuth Apps → New OAuth App**.
2. Homepage URL: `https://omnix-xxxx.vercel.app`
   Callback URL: `https://omnix-xxxx.vercel.app/api/auth/callback/github`
3. Put its client id and a new client secret in Vercel as `GITHUB_CLIENT_ID` and
   `GITHUB_CLIENT_SECRET`. Keep the local app's values in `.env`.

### 5. Sign-in and Gmail: Google

Google allows several redirect URIs, so the same OAuth client can serve both.

1. Google Cloud console → APIs & Services → **Credentials** → your OAuth client.
2. **Authorized JavaScript origins:** add `https://omnix-xxxx.vercel.app`
3. **Authorized redirect URIs:** add both
   - `https://omnix-xxxx.vercel.app/api/auth/callback/google` (sign-in)
   - `https://omnix-xxxx.vercel.app/api/connections/gmail/callback` (connecting Gmail)
4. **Audience** (Google Auth Platform). What **Testing** status limits
   ([Google's rules](https://support.google.com/cloud/answer/15549945)):
   - **Signing in with Google works for anyone.** It asks only for `openid email profile`, which
     Google exempts from the test-user list.
   - **Connecting Gmail works only for listed test users** (up to 100), and they have to reconnect
     every 7 days. Gmail's scopes are Google **restricted scopes**. For a demo, add people's Google
     accounts as test users; opening Gmail to the public needs Google's verification.

### 6. Background jobs: Inngest Cloud

1. app.inngest.com → sign up (free) → **Integrations → Vercel** → connect the Omnix project.
   This sets `INNGEST_EVENT_KEY` and `INNGEST_SIGNING_KEY` on Vercel for you.
2. Redeploy. In Inngest's **Apps** page, Omnix should appear with its functions (the scheduler and
   the task runner). If not, choose **Sync app** with `https://omnix-xxxx.vercel.app/api/inngest`.
3. Do **not** set `INNGEST_DEV` on Vercel.

### 7. Check the live site

- Signed out, **Launch app** goes to sign-up; `/workspace` redirects.
- Sign up with GitHub (and Google if you're a test user).
- Chat with the Researcher: one search, an answer with links, in seconds.
- Analyst: a chart is shared and its link downloads.
- Tasks: a task with **Run now** reaches the Inbox; Inngest shows the run.
- Run panel: steps and the number check appear.

## Environment variables on Vercel

| Variable | Value | Notes |
|---|---|---|
| `DATABASE_URL` | Neon `production` branch, pooled | Step 1 |
| `NEXT_PUBLIC_APP_URL` | `https://omnix-xxxx.vercel.app` | Step 3, then redeploy |
| `NEXTAUTH_URL` | same | Step 3 |
| `NEXTAUTH_SECRET` | **new** random value | `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `TOKEN_ENCRYPTION_KEY` | **same as local** | Connected accounts copied into the branch are encrypted with it; a new key would make them unreadable (everyone reconnects) |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | the production OAuth app | Step 4 |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | same as local | Step 5 |
| `GROQ_API_KEY` | same as local | Free tier: 200,000 tokens a day **shared by every user** |
| `AI_MODEL` | `openai/gpt-oss-120b` | Required in production (D59) |
| `AI_UNLIMITED_USERS` | your sign-in email | Optional: skips the per-user token limits (D68) so you can demo freely |
| `AI_DAILY_TOKENS_PER_USER` | leave out | Default 30,000 per user per 24 h (D68) |
| `AI_FALLBACK_MODEL` | leave out | Default `openai/gpt-oss-20b` when the main model's daily limit is spent (D69) |
| `TAVILY_API_KEY` | same as local | 1,000 searches a month |
| `E2B_API_KEY` | same as local | Spends the one-time credit while VMs run |
| `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` | set by the Inngest integration | Step 6 |
| `RESEND_API_KEY` / `EMAIL_FROM` | optional | Only to also email task results |
| `NEXT_PUBLIC_SENTRY_DSN` | from your Sentry project | Error tracking (free plan). Unset, nothing is reported; set it, then redeploy |
| `SENTRY_AUTH_TOKEN` / `SENTRY_ORG` / `SENTRY_PROJECT` | optional | Uploads source maps at build time so stack traces show the real code |

**Leave out:** `INNGEST_DEV`, `AI_BASE_URL`, and `OPENROUTER_API_KEY` / `OPENROUTER_MODEL` (with
both keys set, Groq is used anyway, but there's no reason to ship an unused key).

## Free-plan limits to know

- **Groq:** 200,000 tokens a day **per model** and 8,000 a minute, counted over a rolling window
  and shared by everyone using the site. When `gpt-oss-120b`'s day is spent, `gpt-oss-20b` answers
  (D69), which doubles it to roughly 100–160 agent answers a day. Each user gets at most 30,000 a
  day and the plan's 100,000 a month (D68), so one visitor can't use up everyone's day.
- **Tavily:** 1,000 searches a month.
- **E2B:** VMs pause themselves after 10 idle minutes; while running they spend the one-time credit.
- **Inngest:** the scheduler wakes every 5 minutes (D62), about 9,000 runs a month plus tasks,
  within the free plan.
- **Vercel Hobby:** for personal, non-commercial projects.
