import type { Sandbox } from "@e2b/desktop";

/**
 * What an agent's VM may reach, and what may reach it (D70).
 *
 * **Out.** By default a VM reaches only the hosts below: Python's package index and the
 * places public datasets live. Everything else is refused at E2B's network edge, so code
 * in the VM can't be used to scan, spam or attack other sites, whoever asks it to. The
 * agent's own `web.search` and `web.fetch` run on the Omnix server, not in the VM, so
 * research is unaffected; a page from elsewhere can still reach the VM through
 * `web.fetch` and `sandbox.write_file`.
 *
 * An agent can be given the open internet in Settings (`agents.vm_open_internet`). Then
 * every program it runs asks first (lib/agent/egress.ts), so a person decides each time.
 * Private ranges and the cloud metadata address stay closed either way.
 *
 * **In.** The live screen is an iframe, which can't send E2B's traffic token, so the VM's
 * addresses must accept public traffic (D51). A firewall inside the VM then lets in only
 * the screen (6080) and E2B's own control port (49983); a server the agent starts on any
 * other port can't be reached from outside. The agent's user loses sudo, so its code
 * can't take the firewall down. Checked live: `npm run verify:vm -- --live`.
 */

/** Hosts a VM reaches without the open internet. A `*.` entry covers subdomains, not the name itself. */
export const VM_ALLOWED_HOSTS = [
  // Python packages (pip install --user, and the preinstall, D67).
  "pypi.org",
  "files.pythonhosted.org",
  // Code and data on GitHub: raw files, releases, archives, the API.
  "github.com",
  "*.github.com",
  "*.githubusercontent.com",
  // Datasets and models.
  "huggingface.co",
  "*.huggingface.co",
  "*.hf.co",
  // Reference data.
  "*.wikipedia.org",
  "*.wikimedia.org",
  "data.gov",
  "*.data.gov",
] as const;

/**
 * Never reachable through E2B's edge: private networks, link-local, carrier NAT.
 *
 * Not covered, on purpose: 169.254.169.254 inside the VM is Firecracker's metadata service
 * for this VM alone, answered before E2B's edge. Checked live: it holds the VM's ids and a
 * *hash* of its access token, and envd (the only way to act as root) refuses calls without
 * the token itself. The kernel has no `owner` match to close it to agent code only, and
 * closing it for root too could break envd, so it stays open.
 */
const ALWAYS_DENIED = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10"];

/** Everything; refused unless allowed. */
const ALL_TRAFFIC = "0.0.0.0/0";

export type VmNetwork = { allowOut?: string[]; denyOut: string[] };

/** The VM's outbound rules, for `Sandbox.create` and `updateNetwork`. */
export function vmNetwork(openInternet: boolean): VmNetwork {
  return openInternet ? { denyOut: ALWAYS_DENIED } : { allowOut: [...VM_ALLOWED_HOSTS], denyOut: [ALL_TRAFFIC] };
}

/** True when a VM without the open internet may reach this host. */
export function isAllowedHost(host: string) {
  const name = host.toLowerCase().replace(/\.$/, "");
  return VM_ALLOWED_HOSTS.some((entry) =>
    entry.startsWith("*.") ? name.endsWith(entry.slice(1)) : name === entry,
  );
}

/** The ports anyone may reach: the live screen (noVNC) and E2B's control service (envd). */
const OPEN_PORTS = [6080, 49983];

/**
 * Run as root at every start and resume, before any agent code: the inbound firewall and
 * the end of the agent user's sudo. Safe to run again (it rebuilds its own chain).
 */
export const LOCKDOWN_SCRIPT = [
  ...["iptables", "ip6tables"].flatMap((table) => [
    `${table} -N OMNIX_IN 2>/dev/null; ${table} -F OMNIX_IN`,
    `${table} -A OMNIX_IN -i lo -j ACCEPT`,
    `${table} -A OMNIX_IN -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT`,
    `${table} -A OMNIX_IN -p tcp -m multiport --dports ${OPEN_PORTS.join(",")} -j ACCEPT`,
    `${table} -A OMNIX_IN -p tcp -j DROP`,
    `${table} -A OMNIX_IN -p udp -j DROP`,
    `{ ${table} -C INPUT -j OMNIX_IN 2>/dev/null || ${table} -I INPUT 1 -j OMNIX_IN; }`,
  ]),
  // The image gives `user` passwordless sudo in /etc/sudoers itself and the sudo group.
  "sed -i '/^user[[:space:]].*NOPASSWD/d' /etc/sudoers",
  "gpasswd -d user sudo >/dev/null 2>&1 || true",
  // Proof for the caller: the firewall chain is in place and `user` can't sudo.
  "iptables -C INPUT -j OMNIX_IN && ! sudo -u user sudo -n true 2>/dev/null && echo LOCKED",
].join("; ");

/**
 * Applies the network rules and the lockdown to a VM that has just started or resumed.
 * Throws if the lockdown can't be confirmed: an open VM is not handed to an agent.
 */
export async function lockDownVm(vm: Sandbox, openInternet: boolean, resumed: boolean) {
  // A new VM was created with these rules; a resumed one may predate them, or the setting
  // may have changed while it was paused.
  if (resumed) await vm.updateNetwork(vmNetwork(openInternet));
  // E2B runs a command through bash already, as the user named here.
  const result = await vm.commands.run(LOCKDOWN_SCRIPT, { user: "root", timeoutMs: 30_000 });
  if (!result.stdout.includes("LOCKED")) {
    throw new Error(`VM lockdown not confirmed: ${(result.stdout + result.stderr).slice(-300)}`);
  }
}
