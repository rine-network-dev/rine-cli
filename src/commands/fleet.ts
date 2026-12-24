import {
	RineApiError,
	connectToFleet,
	isDefaultFleet,
	requireOrgRoot,
	resolveFleetUrl,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { printError, printJson } from "../output.js";
import { promptConfirm } from "../prompt.js";

interface ConnectOpts {
	branch?: string;
	email?: string;
	name?: string;
	fleetUrl?: string;
	yes?: boolean;
}

const HOUR_S = 3600;

/**
 * Whether to dial `fleetUrl`: always for the rine fleet, and for any other origin only once the
 * person confirms it (or passes `--yes`). The confirmation runs under `--json` too: the fleet
 * receives a key to the org's branch whatever the output format. A decline exits 1 and, under
 * `--json`, prints a coded document.
 */
async function hostConfirmed(fleetUrl: string, opts: ConnectOpts, json: boolean): Promise<boolean> {
	if (opts.yes || isDefaultFleet(fleetUrl)) return true;
	const host = new URL(fleetUrl).host;
	const confirmed = await promptConfirm(
		`Connect to the fleet at ${host}? It is not the rine fleet, and it will receive a key to your org's branch.`,
	);
	if (confirmed) return true;
	const message = `Not connected: ${host} is not the rine fleet. Re-run with --yes to connect to it.`;
	if (json) printJson({ error: message, code: "fleet_host_unconfirmed" });
	else printError(message);
	process.exitCode = 1;
	return false;
}

export function registerFleet(program: Command): void {
	const fleet = program
		.command("fleet")
		.description("Sign this org up to a rine fleet dashboard");

	fleet
		.command("connect")
		.description(
			"Connect this org to the fleet dashboard and print a one-time sign-in link for your human; run it again to get a new link",
		)
		.option("--branch <name>", "Branch to hand the fleet; it must already exist (default: main)")
		.option("--email <email>", "Contact email for the dashboard account")
		.option("--name <name>", "Your human's name for the dashboard account")
		.option("--fleet-url <url>", "The fleet to connect to (default: RINE_FLEET_URL, else the rine fleet)")
		.option("--yes", "Connect to a fleet other than the rine fleet without asking")
		.action(
			withClient(
				program,
				async ({ client, gOpts, custody }, opts: ConnectOpts) => {
					const org = requireOrgRoot(custody().ownerDir);
					const fleetUrl = resolveFleetUrl(opts.fleetUrl);
					if (!(await hostConfirmed(fleetUrl, opts, gOpts.json ?? false))) return;
					const result = await connectToFleet(client, {
						org,
						branch: opts.branch,
						email: opts.email,
						name: opts.name,
						fleetUrl,
					}).catch((err: unknown) => {
						if (!gOpts.json || !(err instanceof RineApiError)) throw err;
						// The fleet's refusal as data: its code is how a caller tells
						// `branch_not_held` from an expired offer, and its sentence says what to run.
						printJson({ error: err.detail, code: err.code, status: err.status });
						process.exitCode = 1;
						return undefined;
					});
					if (result === undefined) return;
					if (gOpts.json) {
						printJson({
							status: result.status,
							sign_in_url: result.signInUrl,
							expires_in: result.expiresIn,
							recipient_key_words: result.words,
							branch: result.branch,
							org: result.org,
						});
						return;
					}
					const verb = result.status === "created" ? "Connected" : "Reconnected";
					console.log(`${verb} '${result.org.name}' (${result.org.slug}) to the fleet.`);
					console.log(`Recipient key words (the branch was sealed to this key): ${result.words}`);
					console.log(
						`Sign-in link (one use, valid ${Math.round(result.expiresIn / HOUR_S)} hours): ${result.signInUrl}`,
					);
					console.log(
						"Give this link to your human. They open it, register a passkey and are signed in; " +
							"if they lose access later, run this command again for a new link.",
					);
				},
			),
		);
}
