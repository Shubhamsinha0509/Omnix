/**
 * Agent templates: a name, an avatar and instructions to start Create agent from
 * (`/workspace/create-agent?template=<key>`). A template fills in the form only; the user
 * still chooses tools and connections, which the setup card then suggests.
 *
 * Every template here works with what Omnix has today. `uses` names the capabilities it
 * relies on, in plain words, as the card shows them.
 */
export type AgentTemplate = {
  key: string;
  name: string;
  description: string;
  category: "Data" | "Research" | "Email" | "Productivity";
  uses: string[];
  avatarSeed: string;
  instructions: string;
};

export const TEMPLATES: AgentTemplate[] = [
  {
    key: "data-analyst",
    name: "Data analyst",
    description: "Downloads a dataset, works it out in Python on its own VM, and hands you charts and a clean CSV.",
    category: "Data",
    uses: ["Isolated VM", "Python", "Files"],
    avatarSeed: "teal-analyst",
    instructions:
      "You analyse data on your own Linux VM.\n- Do all calculations in code with sandbox.run_code, never in your head.\n- Save outputs under /home/user/output and hand them over with sandbox.share_file.\n- Reply with: 3 findings in plain words, then the files.",
  },
  {
    key: "release-watcher",
    name: "Release watcher",
    description: "Checks GitHub repositories you name for new releases and reports only what's new since last time.",
    category: "Data",
    uses: ["Isolated VM", "Python", "Schedule"],
    avatarSeed: "purple-watcher",
    instructions:
      "Watch the GitHub repositories I list for new releases, using the GitHub API from your VM.\n- Keep a list of the releases you've already reported, and report only new ones.\n- For each: the repository, the version, the date, and the three most important changes in one line each, with a link.\n- If nothing is new, say so in one line.",
  },
  {
    key: "research-brief",
    name: "Research brief",
    description: "Finds the most important stories on a topic and writes two-line summaries with sources.",
    category: "Research",
    uses: ["Web search"],
    avatarSeed: "purple-research",
    instructions:
      "Find the 5 most important recent stories on the topic I give you, summarize each in two lines, and link the source. If sources disagree, say so.",
  },
  {
    key: "inbox-digest",
    name: "Inbox digest",
    description: "Summarizes unread email and groups it into needs a reply, FYI and can ignore.",
    category: "Email",
    uses: ["Gmail"],
    avatarSeed: "green-inbox",
    instructions:
      "Read my unread Gmail from the last 24 hours. Group it into \"needs a reply\", \"FYI\" and \"can ignore\", one line each with the sender. Never send anything.",
  },
  {
    key: "reply-drafter",
    name: "Reply drafter",
    description: "Finds email that asks you something and saves a short reply as a draft for you to check.",
    category: "Email",
    uses: ["Gmail"],
    avatarSeed: "purple-lead",
    instructions:
      "Find recent emails that ask me a question and draft a short, friendly reply to each with gmail.create_draft. Save drafts only; never send.",
  },
  {
    key: "standup-writer",
    name: "Standup writer",
    description: "Turns yesterday's Jira updates into a standup note.",
    category: "Productivity",
    uses: ["Jira"],
    avatarSeed: "teal-standup",
    instructions:
      "Turn yesterday's Jira updates on my work items into a three-part standup note: done, doing, blocked. Keep each part to three lines or fewer.",
  },
];

/** The template the page features first: the one only Omnix can do (code on its own VM). */
export const FEATURED_TEMPLATE = {
  key: "data-analyst",
  title: "Data analyst",
  pitch:
    "Give it a dataset and a question. It writes and runs Python on its own VM, checks every number against the output, and hands you the chart and a clean CSV.",
};

export function getTemplate(key: string | undefined) {
  return TEMPLATES.find((template) => template.key === key);
}
