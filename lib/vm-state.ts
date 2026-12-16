// Type only: works on the server and in the browser alike.
import type { ToolSetting } from "@/lib/tools";

/**
 * An agent's Isolated VM setting, as its tool grants express it (D53). Plain data and a
 * plain function, so a server page and a client component can both use it.
 */
export type VmState = {
  /** False when E2B isn't configured: the VM tools aren't offered at all. */
  available: boolean;
  /** On when any VM tool is on (the switch turns them all on or off together). */
  enabled: boolean;
  /** Running code doesn't ask first. */
  trusted: boolean;
  /**
   * The agent can read a connected account, so code always asks, whatever `trusted` says
   * (lib/agent/egress.ts, D54).
   */
  guarded: boolean;
  /**
   * The VM may reach any site, not just the allow-list (D70). Code then always asks too,
   * whatever `trusted` says.
   */
  openInternet: boolean;
};

export function vmStateOf(tools: ToolSetting[], openInternet = false): VmState {
  const vm = tools.filter((tool) => tool.key.startsWith("sandbox."));
  return {
    available: vm.length > 0,
    enabled: vm.some((tool) => tool.enabled),
    trusted: vm.find((tool) => tool.key === "sandbox.run_code")?.approval === "never",
    guarded: tools.some((tool) => tool.provider && tool.enabled && !tool.needsConnection),
    openInternet,
  };
}

/** True when running code asks first whatever the trust setting says. */
export function codeAlwaysAsks(vm: VmState) {
  return vm.guarded || vm.openInternet;
}
