/**
 * `rine relay`, the long-lived inbound webhook funnel daemon. This module
 * registers the command, builds the client (as stream.ts does, not through
 * withClient), resolves the acting agent, refuses to start without its identity
 * keys or a hook secret, then hands over to rine-core's `runRelay`, which owns
 * the reconnect loop (cert → tunnel → listener → per-request handler). The CLI
 * is the process edge: it turns SIGINT into an abort, prints the relay's
 * events (lifecycle events NEVER carry a body) and maps its outcome to the exit
 * code.
 */

import { resolve4 } from "node:dns/promises";
import * as core from "@rine-network/core";
import {
	type RelayEvent,
	RelayFatalError,
	agentKeysExist,
	hookNamePatternError,
	jitteredRefreshMargin,
	missingKeysMessage,
	parsePort,
	relaySeams,
	resolveApiUrl,
	runRelay,
} from "@rine-network/core";
import type { Command } from "commander";
import { createClient } from "../action.js";
import { actorLadder } from "../acting-agent.js";
import { actorOption, namedActor } from "../actor.js";
import { printError } from "../output.js";
import type { GlobalOpts } from "../types.js";
import { refuseHookName } from "./hook-name.js";
import { type RelayOpts, relayRefusal, resolveSecret } from "./relay-hook.js";

/** Where the relay's events go: JSON lines on stdout under `--json`, the pause and stop notices and `--verbose` errors on stderr. */
function eventPrinter(
	json: boolean | undefined,
	verbose: boolean | undefined,
	hookName: string,
): (event: RelayEvent) => void {
	return (event) => {
		switch (event.type) {
			case "lifecycle":
				if (json)
					console.log(JSON.stringify({ event: "lifecycle", data: event.data }));
				else if (event.data.state === "tunnel_paused")
					process.stderr.write(`${event.data.message}\n`);
				else if (event.data.state === "tunnel_revoked")
					process.stderr.write(
						`relay stopped: the server no longer accepts hook '${hookName}' (it was deleted, or its binding was revoked). \`rine hook list\` shows this agent's hooks; \`rine hook create --name ${hookName}\` makes a new one.\n`,
					);
				return;
			case "request":
				if (json) console.log(JSON.stringify(event.event));
				return;
			case "reconnect_error":
				if (verbose)
					process.stderr.write(
						`Reconnecting (attempt ${event.attempt}, error): ${
							event.error instanceof Error
								? (event.error.stack ?? event.error.message)
								: String(event.error)
						}\n`,
					);
		}
	};
}

export function registerRelay(program: Command): void {
	program
		.command("relay")
		.description(
			"Run the inbound webhook funnel relay (long-lived foreground daemon)",
		)
		.addOption(actorOption())
		.option("--hook <name>", "Hook name to relay", "default")
		.option("--port <n>", "Local TLS listener port", "8443")
		.option("--secret-file <path>", "Read the HMAC secret from a file")
		.option("--secret-env <VAR>", "Read the HMAC secret from an environment variable")
		.option("--staging", "Use the Let's Encrypt staging CA (dev)")
		.option("--verbose", "Verbose reconnect logging")
		.action(async (opts: RelayOpts, command: Command) => {
			try {
				if (refuseHookName(opts.hook, hookNamePatternError(opts.hook))) return;
				const gOpts = program.opts<GlobalOpts>();
				const apiUrl = resolveApiUrl();
				// Drawn once for this long-lived relay so co-located agents desynchronize
				// their token refreshes across reconnects.
				const { client, dir, tokenFor } = await createClient({
					apiUrl,
					profile: gOpts.profile,
					refreshMargin: jitteredRefreshMargin(),
				});

				const { actingAgent } = actorLadder(namedActor(command, gOpts), client);
				const agentId = await actingAgent();

				if (!agentKeysExist(dir.path, agentId)) {
					printError(missingKeysMessage(dir.shown, agentId));
					process.exitCode = 2;
					return;
				}

				const port = parsePort(opts.port, "--port");
				const secret = resolveSecret(opts, dir, agentId);

				// One SIGINT listener for the whole relay: it aborts the loop, which
				// closes whichever tunnel is open.
				const controller = new AbortController();
				process.on("SIGINT", () => controller.abort());
				try {
					const { reason } = await runRelay({
						configDir: dir.path,
						agentId,
						client,
						hookName: opts.hook,
						port,
						secret,
						staging: opts.staging,
						signal: controller.signal,
						onEvent: eventPrinter(gOpts.json, opts.verbose, opts.hook),
						mintToken: tokenFor(agentId),
						seams: relaySeams(core, resolve4),
					});
					process.exitCode = reason === "stopped" ? 0 : 1;
				} catch (err) {
					if (!(err instanceof RelayFatalError)) throw err;
					printError(relayRefusal(err, opts, dir, agentId));
					process.exitCode = 2;
				}
			} catch (err) {
				printError(err instanceof Error ? err.message : String(err));
				process.exitCode = 1;
			}
		});
}
