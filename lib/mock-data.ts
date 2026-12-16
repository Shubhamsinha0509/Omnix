/**
 * MOCK DATA, for design checks only. Every placeholder screen it once fed is gone (unbuilt
 * features are hidden rather than shown as samples); what is left is the sample Inbox that
 * `/workspace/inbox?preview=sample` shows in development.
 *
 * Nothing here may be imported from `lib/` — a lint rule enforces it. This file was once
 * the source of a user's plan, which put a hard-coded "free" inside two live limit checks;
 * a plan now comes from `subscriptions` (lib/billing). Mock data belongs in the screens
 * that draw it and nowhere else.
 */

/**
 * Sample inbox for design checks only: `/workspace/inbox?preview=sample` in development.
 * The real inbox reads `notifications` (lib/notifications.ts); nothing here is stored.
 */
export const MOCK_INBOX_ITEMS = (agent: { id: string; name: string; avatarSeed: string }) => {
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const base = {
    agentId: agent.id,
    agentName: agent.name,
    agentAvatarSeed: agent.avatarSeed,
    taskName: null,
    runId: null,
  };
  return [
    {
      ...base,
      id: "sample-approval",
      kind: "approval_request" as const,
      title: "Wants to send an email",
      body: "",
      unread: true,
      createdAt: at(2),
      approval: {
        id: "sample-approval",
        tool: "gmail.send",
        label: "Sending email",
        summary: `${agent.name} wants to send an email`,
        details: [
          { label: "To", value: "events@brightloop.example" },
          { label: "Message", value: "Thanks for the reminder. See you at 6:30 PM." },
        ],
        expiresAt: at(-60 * 24),
        resumable: true,
      },
      approvalState: "pending" as const,
    },
    {
      ...base,
      id: "sample-digest",
      kind: "task_result" as const,
      title: "Morning inbox digest",
      // Invented senders: sample data must never be anyone's real inbox.
      body: "5 new emails since yesterday. All unread. Two were the same Brightloop thread, so they're listed once.\n\n| From | Subject | Time |\n| --- | --- | --- |\n| Brightloop Events | Product workshop: reminder | 12:26 |\n| Northwind Weekly | This week's newsletter | 15:04 |\n| Kestrel Foods | Promo: 20% off lunch | 11:43 |",
      unread: true,
      createdAt: at(90),
      approval: null,
      approvalState: null,
    },
    {
      ...base,
      id: "sample-failed",
      kind: "task_failed" as const,
      title: "Run failed",
      body: "GitHub isn't connected yet",
      unread: false,
      createdAt: at(60 * 26),
      approval: null,
      approvalState: null,
    },
  ];
};
