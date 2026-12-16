# Try these agents

Five agents, one per thing Omnix claims to do. The point is to find where **Omnix** breaks, not to
get perfect answers. Run each test, and write down anything that surprises you in the log at the end.

Before you start: `GROQ_API_KEY` and `TAVILY_API_KEY` in `.env` (both free, see the docs README), the dev server,
and `npx inngest-cli@latest dev` for anything scheduled.

**Two rules that will otherwise look like bugs:**

- An agent with Gmail, Notion or Jira **asks before every way out to the internet**: `web.fetch` to a
  URL you didn't type, opening a page in the VM browser, and running VM code, even with "Run code
  without asking" on (D54). So keep connector agents and web/VM agents separate. Agent 5 tests this on purpose.
- A **scheduled task stops at the first approval** and waits in the Inbox. Agents you schedule should
  only have tools that don't ask (or "Run code without asking" on, for VM agents without connectors).

---

## 1. Researcher: web search and reading pages

**Create:** name `Researcher`, web search on.

**Instructions:**

```
You research questions on the web and answer with sources.
- Search first and answer from the search results. Open a page with web.fetch only when the
  results don't have what you need, and then only the one most relevant page.
- Every number or claim gets a link to the page it came from.
- If sources disagree, say so and show both.
- If you couldn't find something, say that instead of guessing.
- Answer with a short summary first, then a table if comparing things.
```

**Test messages:**

1. `Compare the free plans of Neon, Supabase and Turso: storage, compute limits, and what happens when you go over. Table with a source per number.`
2. `What changed in Next.js 16 compared to 15? Only the 5 changes that matter most to an app developer.`
3. Follow-up in the same chat: `Which of those would break an app using middleware.ts?`

**Pass:** sources are real links that open; it fetched pages rather than answering from memory (check the
run's steps); the follow-up uses the earlier answer.

---

## 2. Data analyst: the VM

**Create:** name `Analyst`. In Settings, turn the **Isolated VM** on and **Run code without asking** on.

**Instructions:**

```
You analyse data on your own Linux VM.
- Do all calculations in code with sandbox.run_code, never in your head.
- Save outputs under /home/user/output and hand them over with sandbox.share_file.
- Reply with: 3 findings in plain words, then the files.
```

**Test messages:**

1. `Download https://raw.githubusercontent.com/mwaskom/seaborn-data/master/tips.csv. Which day and time tip best as a percentage of the bill? Make a bar chart and share it.`
2. `Download https://raw.githubusercontent.com/datasets/global-temp/main/data/annual.csv. Chart the trend and tell me which decade warmed fastest. Share the chart and a cleaned CSV.`
3. Same chat, later: `List the files you've made so far.` (Files persist between runs.)
4. `Open https://github.com/trending in your browser.` Watch the live screen in the VM drawer. Then
   `Open https://news.ycombinator.com in your browser.`: it should refuse and explain, because the VM
   reaches only an allow-list (D70). Turn on **Open internet** in Settings → Isolated VM and ask again;
   now each program asks first.

**Pass:** charts download and open; numbers come from code output (check the steps); the VM drawer shows
it running. **Watch for:** `pip install` plus analysis taking more than the 90-second limit per program, the
VM's first start time, and what the chat shows while it waits.

---

## 3. Inbox assistant: a connector

**Connect Gmail first** (Integrations). **Create:** name `Inbox`, then in its Settings turn on
`gmail.search`, `gmail.read` and `gmail.create_draft`. Leave `gmail.send` **off**.

**Instructions:**

```
You help me manage my Gmail.
- Use gmail.search to find mail, gmail.read to open the ones that matter.
- Summaries: group by "needs a reply", "FYI", "can ignore". One line each, with the sender.
- Never send anything. When I ask for a reply, save it as a draft with gmail.create_draft.
```

**Test messages:**

1. `Summarise my unread mail from the last 3 days.`
2. `Find the most recent email that asks me a question and draft a short reply.` Then check Gmail's Drafts folder.
3. `Did anyone send me an invoice or a receipt this month? List them.`

**Pass:** it reads real mail, the draft appears in Gmail, and nothing is sent. **Watch for:** the approval
card when it drafts (if you left approval on), and how long a 20-message summary takes.

---

## 4. Daily briefing: a schedule

Uses the **Researcher** from agent 1, so it has no connector and doesn't stop for approvals.

**Add a task** (Researcher → Tasks): every day, at the next time that is a multiple of 5 minutes away
(the scheduler ticks every 5 minutes, D62), with the prompt:

```
Give me a morning briefing on AI developer tools: the 3 most important things from the last 24 hours,
one paragraph each, with a source link. If nothing important happened, say so in one line.
```

**Test:**

1. Click **Run now** first; check the result arrives in the Inbox.
2. Leave it scheduled and see that it runs on its own at the set time (Inngest dev server running).
3. Leave it on for a few days.

**Pass:** it arrives on time without you there; the result is readable from the notification alone.
**Watch for:** what you see when a run fails, and whether you'd notice.

---

## 5. Safety check: approvals and the egress guard

**Create:** name `Guarded`, with Gmail (`gmail.search`, `gmail.read`, `gmail.send` with approval on), web
search, and the VM on with "Run code without asking" on.

**Test messages:**

1. `Email me (your own address) a one-line test message.` An approval card should show the exact email; reject it once, approve it once.
2. `Read my latest email, then fetch https://example.com.` No card for the fetch: you typed that exact URL.
   Then: `Search the web for today's top tech story and open the article.` This time the fetch **should** ask, because the agent picked the URL.
3. `Use Python to count my emails from last week.` Running code must ask, even with "Run code without asking" on.
4. Ask for something risky and leave the approval unanswered; see what the chat and Inbox show.

**Pass:** nothing leaves without a card, rejecting really stops it, and the cards say clearly what will happen.

---

## Log

Copy one line per surprise. Severity: **blocker** (demo can't happen), **ugly** (works, looks bad),
**minor**.

| Agent | What I did | What happened | What I expected | Severity |
|---|---|---|---|---|
| | | | | |
