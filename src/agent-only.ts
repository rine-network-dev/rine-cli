import {
	AGENT_ONLY_ENV,
	ConsentEnvError,
	OpTier,
	agentOnlyFromEnv,
	operationByCli,
} from "@rine-network/core";
import type { Command } from "commander";

/** The space-joined command path (`"group create"`): the key the operation catalog uses. */
export function commandPath(command: Command): string {
	const names: string[] = [];
	for (let node: Command | null = command; node?.parent; node = node.parent) {
		names.unshift(node.name());
	}
	return names.join(" ");
}

/**
 * Under `RINE_AGENT_ONLY` a command whose operation is not Agent tier is refused before it
 * runs: it would need the org root, which an agent-only runtime never loads. A command the
 * catalog does not know is left to run, because the catalog gate keeps every command mapped.
 * With the variable unset the hook does nothing.
 */
export function refuseOutsideAgentTier(program: Command): void {
	program.hook("preAction", (_, action) => {
		try {
			if (!agentOnlyFromEnv()) return;
		} catch (err) {
			if (!(err instanceof ConsentEnvError)) throw err;
			program.error(err.message, { exitCode: 1 });
		}
		const path = commandPath(action);
		const tier = operationByCli(path)?.tier;
		if (tier !== undefined && tier !== OpTier.Agent) {
			program.error(
				`rine ${path} needs the org, and ${AGENT_ONLY_ENV}=1 keeps this runtime to its own agent: run it where the org root lives.`,
				{ exitCode: 1 },
			);
		}
	});
}
