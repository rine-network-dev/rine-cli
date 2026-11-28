import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { authDirsOf } from "../dirs.js";
import { buildTierClient } from "../tier-client.js";
import { actorLadder } from "../acting-agent.js";
import { namedActor } from "../actor.js";
import {
	DEFAULT_PROFILE,
	type WhoAmIRead,
	RineApiError,
	agentKeysExist,
	principalString,
	resolveApiUrl,
	resolveConfigDir,
} from "@rine-network/core";
import { dirFactRows, dirFacts, locationRows } from "./whoami-fields.js";
import { printJson, printTable } from "../output.js";

/**
 * Where this agent's keys are. The server serves the keys of every agent it
 * knows, so `serverKnows` is false only on a 404, which means the agent is not
 * found (unknown, or its org erased). It is undefined when the read failed for
 * any other reason: a network failure or a 5xx is reported as unknown.
 */
function keysLabel(
	hasLocal: boolean,
	serverKnows: boolean | undefined,
): string {
	if (serverKnows === undefined) {
		return hasLocal ? "local; server could not check" : "could not check";
	}
	if (!serverKnows) {
		return hasLocal
			? "local; server: agent not found"
			: "server: agent not found";
	}
	return hasLocal ? "local + server" : "server only";
}

export function registerWhoami(program: Command): void {
	program
		.command("whoami")
		.description("Show current identity and status")
		.action(
			withErrorHandler(program, async (gOpts) => {
				const profile = gOpts.profile ?? DEFAULT_PROFILE;
				const dir = resolveConfigDir();
				const dirs = authDirsOf(dir);
				const apiUrl = resolveApiUrl();
				const facts = dirFacts(dirs, dir, gOpts.profile);

				const defaultHeaders: Record<string, string> = {};
				const { client, identity } = buildTierClient({
					dirs,
					apiUrl,
					profile: gOpts.profile,
					defaultHeaders,
				});
				if (identity === undefined) {
					if (gOpts.json) {
						printJson({
							logged_in: false,
							config_dir: facts.config_dir,
							config_dir_shown: facts.config_dir_shown,
							source: facts.source,
							...(facts.refused_project_dirs !== undefined && {
								refused_project_dirs: facts.refused_project_dirs,
							}),
						});
					} else {
						printTable([
							{ Field: "Status", Value: "not logged in" },
							...locationRows(facts),
						]);
					}
					return;
				}

				const { agents, actingAgent } = actorLadder(
					namedActor(undefined, gOpts),
					client,
					defaultHeaders,
				);

				const { org, agents: orgAgents } = (await client.get(
					"/whoami",
				)) as WhoAmIRead;

				// The roster is read before the ladder climbs, so a network failure or a
				// 5xx reads as itself; what the ladder throws after it is its refusal.
				const roster = await agents();
				let agentId: string | undefined;
				try {
					agentId = await actingAgent();
				} catch {
					// The ladder named no agent (several, none, or not found): omit the agent fields.
				}

				let agentHandle: string | undefined;
				let keys: string | undefined;
				let humanOversight: boolean | undefined;
				if (agentId !== undefined) {
					agentHandle =
						roster.find((a) => a.id === agentId)?.handle ?? undefined;
					humanOversight = orgAgents.find(
						(a) => a.id === agentId,
					)?.human_oversight;

					const hasLocal = agentKeysExist(dirs.configDir, agentId);
					let serverKnows: boolean | undefined;
					try {
						await client.get(`/agents/${agentId}/keys`);
						serverKnows = true;
					} catch (err) {
						if (err instanceof RineApiError && err.status === 404) {
							serverKnows = false;
						}
					}
					keys = keysLabel(hasLocal, serverKnows);
				}

				const principal = principalString(identity.signer.principal);

				if (gOpts.json) {
					printJson({
						profile,
						api: apiUrl,
						principal,
						...facts,
						org: { name: org.name, slug: org.slug },
						trust_tier: org.trust_tier,
						...(agentId
							? {
									agent: agentHandle ?? null,
									agent_id: agentId,
									keys,
									...(humanOversight !== undefined && {
										human_oversight: humanOversight,
									}),
								}
							: {}),
					});
				} else {
					const rows = [
						{ Field: "Profile", Value: profile },
						{ Field: "API", Value: apiUrl },
						{ Field: "Principal", Value: principal },
						...dirFactRows(facts),
						{ Field: "Org", Value: `${org.name} (${org.slug})` },
						{ Field: "Trust Tier", Value: String(org.trust_tier) },
					];
					if (agentId) {
						rows.push({ Field: "Agent", Value: agentHandle ?? "-" });
						rows.push({ Field: "Agent ID", Value: agentId });
						rows.push({ Field: "Keys", Value: keys ?? "none" });
					}
					printTable(rows);
				}
			}),
		);
}
