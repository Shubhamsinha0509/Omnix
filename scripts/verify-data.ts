/**
 * Your data (D61): downloading it (lib/export.ts) and deleting a single chat
 * (lib/agents.ts `deleteOwnedConversation`), against the real database.
 *
 *   npm run verify:data
 *
 * Works on two throwaway users it creates and deletes at the end, even if a check throws:
 * one with something in every table, and one whose data must never appear in the first
 * one's export. No VM is started and no provider is called.
 */
import { createRequire, register } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

register(pathToFileURL(path.join(import.meta.dirname, "ts-alias-hook.mjs")));
const require = createRequire(import.meta.url);
require("@next/env").loadEnvConfig(path.resolve(import.meta.dirname, ".."), true, { info() {}, error() {} });

let passed = 0;
let failed = 0;
function check(name: string, condition: unknown, detail?: unknown) {
  if (condition) passed++;
  else failed++;
  console.log(`  ${condition ? "ok  " : "FAIL"} ${name}${condition || detail === undefined ? "" : ` — ${JSON.stringify(detail)}`}`);
}

/** Strings that must never leave the database in an export. */
const SECRET_ACCESS = "v1:access-token-that-must-not-be-exported";
const SECRET_REFRESH = "v1:refresh-token-that-must-not-be-exported";
const OTHER_MARK = "other-users-private-agent";

async function main() {
  const { eq, inArray } = await import("drizzle-orm");
  const schema = await import("@/db");
  const { db } = schema;
  const { exportAccountData } = await import("@/lib/export");
  const { deleteOwnedConversation } = await import("@/lib/agents");

  const stamp = Date.now();
  const userIds: number[] = [];

  try {
    // ── Two users ──────────────────────────────────────────────────────────────
    const [me] = await db
      .insert(schema.users)
      .values({ email: `data-check-${stamp}@example.invalid`, name: "Data check" })
      .returning();
    const [other] = await db
      .insert(schema.users)
      .values({ email: `data-check-other-${stamp}@example.invalid`, name: "Other" })
      .returning();
    userIds.push(me.id, other.id);
    await db.insert(schema.agents).values({ userId: other.id, name: OTHER_MARK });

    // ── Something in every table, for `me` ─────────────────────────────────────
    const [agent] = await db.insert(schema.agents).values({ userId: me.id, name: "Exported agent" }).returning();
    await db.insert(schema.agentTools).values({ agentId: agent.id, tool: "time.now" });
    const [keep] = await db.insert(schema.conversations).values({ agentId: agent.id, userId: me.id, title: "Keep me" }).returning();
    const [drop] = await db.insert(schema.conversations).values({ agentId: agent.id, userId: me.id, title: "Delete me" }).returning();
    // Past one export page (500), so paging is exercised.
    const MESSAGES = 520;
    await db.insert(schema.messages).values(
      Array.from({ length: MESSAGES }, (_, i) => ({ conversationId: keep.id, role: i % 2 ? ("assistant" as const) : ("user" as const), content: `message ${i}` })),
    );
    await db.insert(schema.messages).values({ conversationId: drop.id, role: "user", content: "in the chat to delete" });
    const [task] = await db.insert(schema.tasks).values({ agentId: agent.id, userId: me.id, name: "Daily", prompt: "Summarise" }).returning();
    const [run] = await db.insert(schema.runs).values({ agentId: agent.id, userId: me.id, conversationId: drop.id, trigger: "chat", status: "waiting_approval" }).returning();
    const [step] = await db.insert(schema.runSteps).values({ runId: run.id, seq: 0, type: "tool_call", tool: "gmail.send", payload: { to: "x@example.invalid" } }).returning();
    const [approval] = await db
      .insert(schema.approvals)
      .values({ runId: run.id, userId: me.id, conversationId: drop.id, stepId: step.id, tool: "gmail.send", toolCallId: "call_1", summary: "Send an email", resume: { messages: ["working state"] }, expiresAt: new Date(stamp + 86_400_000) })
      .returning();
    const [notification] = await db
      .insert(schema.notifications)
      .values({ userId: me.id, kind: "task_result", title: "Done", agentId: agent.id, taskId: task.id, runId: run.id })
      .returning();
    await db.insert(schema.connections).values({ userId: me.id, provider: "gmail", accountLabel: "me@example.invalid", accessTokenEnc: SECRET_ACCESS, refreshTokenEnc: SECRET_REFRESH, scopes: ["gmail.readonly"] });
    await db.insert(schema.sandboxes).values({ agentId: agent.id, userId: me.id, providerId: "e2b-internal-id" });
    await db.insert(schema.vmUsage).values({ userId: me.id, agentId: agent.id, startedAt: new Date(stamp - 60_000), endedAt: new Date(stamp), seconds: 60 });
    await db.insert(schema.subscriptions).values({ userId: me.id, planId: "pro", status: "active" });
    const [file] = await db
      .insert(schema.sharedFiles)
      .values({ userId: me.id, agentId: agent.id, runId: run.id, name: "report.csv", sourcePath: "/home/user/report.csv", mimeType: "text/csv", size: 5, data: Buffer.from("a,b\n1") })
      .returning();

    // ── Export ─────────────────────────────────────────────────────────────────
    console.log("\n== Export (lib/export.ts)");
    const pieces = await exportAccountData(me.id);
    check("an export starts for a real account", pieces !== null);
    let text = "";
    for await (const piece of pieces!) text += piece;
    let doc: Record<string, unknown> = {};
    try {
      doc = JSON.parse(text);
    } catch (error) {
      check("the joined pieces are one valid JSON document", false, String(error));
    }
    check("the joined pieces are one valid JSON document", Object.keys(doc).length > 0);
    check("it says what it is", doc.format === "omnix-export" && doc.version === 1 && typeof doc.exportedAt === "string");
    check("the account is this user", (doc.account as { email?: string })?.email === me.email);

    const rows = (key: string) => (doc[key] ?? []) as Record<string, unknown>[];
    check("agents: this user's agent", rows("agents").length === 1 && rows("agents")[0].id === agent.id, rows("agents").length);
    check("agent tools", rows("agentTools").length === 1);
    check("both chats", rows("conversations").length === 2);
    check(`all ${MESSAGES + 1} messages, across export pages`, rows("messages").length === MESSAGES + 1, rows("messages").length);
    check("tasks, runs, steps", rows("tasks").length === 1 && rows("runs").length === 1 && rows("runSteps").length === 1);
    check("approvals, without their working state", rows("approvals").length === 1 && !("resume" in rows("approvals")[0]));
    check("notifications", rows("notifications").length === 1);
    const exportedConnection = rows("connections")[0] ?? {};
    check("connections, with provider and label", exportedConnection.provider === "gmail" && exportedConnection.accountLabel === "me@example.invalid");
    check("…but no token columns", !("accessTokenEnc" in exportedConnection) && !("refreshTokenEnc" in exportedConnection));
    check("no token value anywhere in the file", !text.includes(SECRET_ACCESS) && !text.includes(SECRET_REFRESH));
    check("VM record without the provider's id", rows("vms").length === 1 && !text.includes("e2b-internal-id"));
    check("VM usage", rows("vmUsage").length === 1);
    check("the plan they are on", rows("subscription")[0]?.planId === "pro");
    const exportedFile = rows("sharedFiles")[0] ?? {};
    check("shared files listed with a download link, not their bytes", exportedFile.download === `/api/files/${file.id}` && !("data" in exportedFile));
    check("nothing of the other user's", !text.includes(OTHER_MARK) && !text.includes(other.email));

    check("no export for an account that doesn't exist", (await exportAccountData(-1)) === null);

    // ── Deleting one chat ──────────────────────────────────────────────────────
    console.log("\n== Deleting one chat (lib/agents.ts)");
    check("a malformed id is just missing", (await deleteOwnedConversation(me.id, agent.id, "not-a-uuid")) === "missing");
    check("someone else can't delete it", (await deleteOwnedConversation(other.id, agent.id, drop.id)) === "missing");
    const [otherAgent] = await db.select().from(schema.agents).where(eq(schema.agents.userId, other.id));
    check("nor under another agent", (await deleteOwnedConversation(me.id, otherAgent.id, drop.id)) === "missing");

    await db.update(schema.conversations).set({ busyUntil: new Date(Date.now() + 60_000) }).where(eq(schema.conversations.id, drop.id));
    check("refused while a reply is being written", (await deleteOwnedConversation(me.id, agent.id, drop.id)) === "busy");
    const stillThere = await db.select().from(schema.conversations).where(eq(schema.conversations.id, drop.id));
    check("…and the chat is untouched", stillThere.length === 1);

    await db.update(schema.conversations).set({ busyUntil: new Date(Date.now() - 1_000) }).where(eq(schema.conversations.id, drop.id));
    check("an expired lease doesn't block it", (await deleteOwnedConversation(me.id, agent.id, drop.id)) === "deleted");

    const count = async (rows: Promise<unknown[]>) => (await rows).length;
    check("the chat is gone", (await count(db.select().from(schema.conversations).where(eq(schema.conversations.id, drop.id)))) === 0);
    check("its messages are gone", (await count(db.select().from(schema.messages).where(eq(schema.messages.conversationId, drop.id)))) === 0);
    check("the run it started is gone", (await count(db.select().from(schema.runs).where(eq(schema.runs.id, run.id)))) === 0);
    check("…with its steps and approval", (await count(db.select().from(schema.runSteps).where(eq(schema.runSteps.id, step.id)))) === 0 && (await count(db.select().from(schema.approvals).where(eq(schema.approvals.id, approval.id)))) === 0);
    const [note] = await db.select().from(schema.notifications).where(eq(schema.notifications.id, notification.id));
    check("a notification about it stays, unlinked from the run", note && note.runId === null);
    const [kept] = await db.select().from(schema.sharedFiles).where(eq(schema.sharedFiles.id, file.id));
    check("a file the agent shared stays, unlinked from the run", kept && kept.runId === null);
    check("the other chat and its messages are untouched", (await count(db.select().from(schema.messages).where(eq(schema.messages.conversationId, keep.id)))) === MESSAGES);
    check("deleting it again: missing", (await deleteOwnedConversation(me.id, agent.id, drop.id)) === "missing");
  } finally {
    // Whatever happened above: no throwaway rows left behind.
    if (userIds.length) await db.delete(schema.users).where(inArray(schema.users.id, userIds));
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
