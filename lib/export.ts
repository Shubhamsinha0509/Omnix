import { asc, eq, getTableColumns } from "drizzle-orm";

import {
  agentTools,
  agents,
  approvals,
  connections,
  conversations,
  db,
  messages,
  notifications,
  runSteps,
  runs,
  sandboxes,
  sharedFiles,
  subscriptions,
  tasks,
  users,
  vmUsage,
} from "@/db";
import { fileHref } from "@/lib/file-links";

/**
 * Everything an account holds, as one JSON document (D61): the "get a copy of your data"
 * right the privacy policy promises, without an email to us.
 *
 * Streamed, table by table and page by page, because a busy account's run history can be
 * larger than a host will return in one response (Vercel: about 4.5 MB unstreamed), and
 * holding it all in memory first would be the same problem on the server.
 *
 * Left out on purpose:
 * - **Connected-account tokens** (encrypted or not). They are credentials, not content, and
 *   a downloaded file is far easier to leak than our database.
 * - **Shared files' bytes.** Up to 5 MB each; listed with a link that downloads them
 *   while signed in (they are kept 30 days, D43).
 * - **Working state:** an approval's `resume` snapshot, OAuth flows in progress, MCP tool
 *   caches, rate-limit counters, and the VM's provider id. None of it is the user's data.
 *
 * Step payloads older than 30 days are already `{"purged": true}` (D43) and appear so.
 */

export const EXPORT_FORMAT = { format: "omnix-export", version: 1 } as const;

/** Rows per database round trip for the big tables. */
const PAGE = 500;

/** A table's columns without the named ones. */
function omit<T extends Record<string, unknown>, K extends keyof T>(columns: T, ...drop: K[]): Omit<T, K> {
  return Object.fromEntries(Object.entries(columns).filter(([key]) => !drop.includes(key as K))) as Omit<T, K>;
}

const connectionColumns = omit(getTableColumns(connections), "accessTokenEnc", "refreshTokenEnc");
const approvalColumns = omit(getTableColumns(approvals), "resume");
const sandboxColumns = omit(getTableColumns(sandboxes), "providerId");
const sharedFileColumns = omit(getTableColumns(sharedFiles), "data");

type Pager = (offset: number, limit: number) => Promise<Record<string, unknown>[]>;

/** Each section of the export: its key and how to read it, a page at a time. */
function sections(userId: number): [string, Pager][] {
  return [
    ["agents", (offset, limit) =>
      db.select().from(agents).where(eq(agents.userId, userId)).orderBy(asc(agents.createdAt), asc(agents.id)).limit(limit).offset(offset)],
    ["agentTools", (offset, limit) =>
      db
        .select(getTableColumns(agentTools))
        .from(agentTools)
        .innerJoin(agents, eq(agentTools.agentId, agents.id))
        .where(eq(agents.userId, userId))
        .orderBy(asc(agentTools.agentId), asc(agentTools.tool))
        .limit(limit)
        .offset(offset)],
    ["conversations", (offset, limit) =>
      db
        .select()
        .from(conversations)
        .where(eq(conversations.userId, userId))
        .orderBy(asc(conversations.createdAt), asc(conversations.id))
        .limit(limit)
        .offset(offset)],
    ["messages", (offset, limit) =>
      db
        .select(getTableColumns(messages))
        .from(messages)
        .innerJoin(conversations, eq(messages.conversationId, conversations.id))
        .where(eq(conversations.userId, userId))
        .orderBy(asc(messages.createdAt), asc(messages.id))
        .limit(limit)
        .offset(offset)],
    ["tasks", (offset, limit) =>
      db.select().from(tasks).where(eq(tasks.userId, userId)).orderBy(asc(tasks.createdAt), asc(tasks.id)).limit(limit).offset(offset)],
    ["runs", (offset, limit) =>
      db.select().from(runs).where(eq(runs.userId, userId)).orderBy(asc(runs.startedAt), asc(runs.id)).limit(limit).offset(offset)],
    ["runSteps", (offset, limit) =>
      db
        .select(getTableColumns(runSteps))
        .from(runSteps)
        .innerJoin(runs, eq(runSteps.runId, runs.id))
        .where(eq(runs.userId, userId))
        .orderBy(asc(runSteps.runId), asc(runSteps.seq))
        .limit(limit)
        .offset(offset)],
    ["approvals", (offset, limit) =>
      db
        .select(approvalColumns)
        .from(approvals)
        .where(eq(approvals.userId, userId))
        .orderBy(asc(approvals.createdAt), asc(approvals.id))
        .limit(limit)
        .offset(offset)],
    ["notifications", (offset, limit) =>
      db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(asc(notifications.createdAt), asc(notifications.id))
        .limit(limit)
        .offset(offset)],
    ["connections", (offset, limit) =>
      db
        .select(connectionColumns)
        .from(connections)
        .where(eq(connections.userId, userId))
        .orderBy(asc(connections.createdAt), asc(connections.id))
        .limit(limit)
        .offset(offset)],
    ["vms", (offset, limit) =>
      db.select(sandboxColumns).from(sandboxes).where(eq(sandboxes.userId, userId)).orderBy(asc(sandboxes.agentId)).limit(limit).offset(offset)],
    ["vmUsage", (offset, limit) =>
      db.select().from(vmUsage).where(eq(vmUsage.userId, userId)).orderBy(asc(vmUsage.startedAt), asc(vmUsage.id)).limit(limit).offset(offset)],
    // At most one row, and only for an account that has been put on a paid plan.
    ["subscription", (offset, limit) =>
      db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).limit(limit).offset(offset)],
    ["sharedFiles", async (offset, limit) =>
      (
        await db
          .select(sharedFileColumns)
          .from(sharedFiles)
          .where(eq(sharedFiles.userId, userId))
          .orderBy(asc(sharedFiles.createdAt), asc(sharedFiles.id))
          .limit(limit)
          .offset(offset)
      ).map((file) => ({ ...file, download: fileHref(file.id) }))],
  ];
}

/**
 * The export as JSON text, in pieces. Null when the account doesn't exist. Joined, the
 * pieces are one valid JSON object: `{ format, version, exportedAt, account, agents, … }`.
 */
export async function exportAccountData(userId: number): Promise<AsyncGenerator<string> | null> {
  const [account] = await db.select().from(users).where(eq(users.id, userId));
  if (!account) return null;

  return (async function* () {
    const head = { ...EXPORT_FORMAT, exportedAt: new Date().toISOString(), account };
    // The head object without its closing brace, so the sections can follow it.
    yield JSON.stringify(head).slice(0, -1);
    for (const [key, page] of sections(userId)) {
      yield `,${JSON.stringify(key)}:[`;
      let first = true;
      for (let offset = 0; ; offset += PAGE) {
        const rows = await page(offset, PAGE);
        for (const row of rows) {
          yield (first ? "" : ",") + JSON.stringify(row);
          first = false;
        }
        if (rows.length < PAGE) break;
      }
      yield "]";
    }
    yield "}";
  })();
}
