/**
 * Detect that the CLI runs inside an agent runtime, so a command that signs with the org key
 * can warn first. Warn, never block: the command still runs. One table of markers; each is an environment
 * variable that runtime sets for the processes it starts (the OpenClaw and Hermes rigs and
 * Claude Code in `compose.openclaw.yml`, `compose.hermes.yml` and `compose.cc.yml`).
 */
import { OpTier, operationByCli } from "@rine-network/core";
import type { Command } from "commander";
import { commandPath } from "../agent-only.js";
import { printError } from "../output.js";

export const RUNTIME_MARKERS: readonly {
	runtime: string;
	vars: readonly string[];
}[] = [
	{ runtime: "Claude Code", vars: ["CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT"] },
	{ runtime: "OpenClaw", vars: ["OPENCLAW_STATE_DIR", "OPENCLAW_CONFIG_PATH"] },
	{ runtime: "Hermes", vars: ["HERMES_HOME", "HERMES_SESSION_KEY"] },
];

/** The two commands that create the org key: there is no other machine to run them from yet. */
const KEY_CREATING = new Set(["register", "onboard"]);

/** The warning printed before a command that signs with the org key, inside an agent runtime. */
export const orgKeyWarning = (runtime: string, path: string): string =>
	`This looks like an agent's environment (${runtime}). rine ${path} signs with your org key, and an agent with a shell here can read that key. Run org-key commands from a machine that runs no agents: https://docs.rine.network/how-to/org-rules/`;

/** The runtime whose marker is set (non-empty) in `env`, or `undefined` in a plain shell. */
export function runtimeOf(
	env: NodeJS.ProcessEnv = process.env,
): string | undefined {
	return RUNTIME_MARKERS.find((m) => m.vars.some((v) => env[v]))?.runtime;
}

/**
 * Before every Admin-tier command except the two that create the org key, print the warning
 * on stderr when a runtime marker is set. It runs before the action body, so before any
 * confirmation, and prints under `--yes` and `--json` too; stdout is untouched.
 */
export function warnBeforeOrgKey(program: Command): void {
	program.hook("preAction", (_, action) => {
		const runtime = runtimeOf();
		if (runtime === undefined) return;
		const path = commandPath(action);
		if (KEY_CREATING.has(path)) return;
		if (operationByCli(path)?.tier === OpTier.Admin)
			printError(orgKeyWarning(runtime, path));
	});
}
