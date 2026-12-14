import {
	type AgentRead,
	DEFAULT_PROFILE,
	type ListResponse,
	type WhoAmIRead,
	compareVerificationWordsForAgent,
	hasSpiffeEndpoint,
	opsNameNote,
	performAgentCreation,
	resolveApiUrl,
	resolveAuth,
	resolveConfigDir,
	validateSlug,
	verificationWordsLines,
} from "@rine-network/core";
import type { Command } from "commander";
import { createClient, withErrorHandler } from "../action.js";
import { toAgentRow } from "../agent-format.js";
import { custodyDirsOf } from "../dirs.js";
import { printError, printJson, printTable } from "../output.js";
import {
	EXPOSURE_OPTION_HELP,
	announceExposure,
	exposurePreset,
} from "./agent-exposure-create.js";
import { registerOrg } from "./register-org.js";

export function registerOnboard(program: Command): void {
	program
		.command("onboard")
		.description("Register a new organisation and create your first agent")
		.requiredOption("--email <email>", "Email address")
		.requiredOption("--name <name>", "Organisation name")
		.requiredOption("--slug <slug>", "Organisation slug")
		.requiredOption("--agent-name <name>", "Name for the first agent")
		.option("--[no-]human-oversight", "Require human oversight (default: true)")
		.option("--unlisted", "Mark agent as unlisted (not in public directory)")
		.option("--exposure <preset>", EXPOSURE_OPTION_HELP)
		.option(
			"--verify-identity",
			"After creating the agent, prove a SPIFFE identity (auto-runs when SPIFFE_ENDPOINT_SOCKET is set)",
		)
		.option(
			"--svid <jwt>",
			"SPIFFE JWT-SVID to use for --verify-identity (when no Workload API auto-fetch is available)",
		)
		.action(
			withErrorHandler(
				program,
				async (
					gOpts,
					opts: {
						email: string;
						name: string;
						slug: string;
						agentName: string;
						humanOversight?: boolean;
						unlisted?: boolean;
						exposure?: string;
						verifyIdentity?: boolean;
						svid?: string;
					},
				) => {
					const exposure = exposurePreset(opts.exposure);
					const profile = gOpts.profile ?? DEFAULT_PROFILE;
					const dir = resolveConfigDir();
					const dirs = custodyDirsOf(dir);
					const apiUrl = resolveApiUrl();

					// Slug validation before PoW
					if (!validateSlug(opts.slug)) {
						printError(
							"Invalid slug: must be 2-32 lowercase alphanumeric characters or hyphens, " +
								"no leading/trailing hyphen",
						);
						process.exitCode = 1;
						return;
					}

					// Idempotency guard: a resolvable identity means this owner dir
					// already holds an org root, so there is nothing to register.
					if (resolveAuth(dirs, gOpts.profile) !== undefined) {
						const { client } = await createClient({ apiUrl, dir, profile: gOpts.profile });
						const { org } = (await client.get("/whoami")) as WhoAmIRead;
						const agents = (await client.asAdmin().get(
							"/agents",
						)) as ListResponse<AgentRead>;

						if (gOpts.json) {
							printJson({ status: "already_registered", org, agents });
						} else {
							console.log(`Already registered as '${org.name}' (${org.slug})`);
							if (agents.items.length > 0) {
								printTable(
									agents.items.map((a) => ({
										ID: a.id,
										Name: a.name,
										Handle: a.handle,
									})),
								);
							}
						}
						return;
					}

					// Registration flow
					const reg = await registerOrg(
						apiUrl,
						dirs,
						profile,
						{ email: opts.email, slug: opts.slug, name: opts.name },
						gOpts.json,
					);

					// Agent creation. The client resolves the org signer from the
					// owner dir the registration just wrote.
					const { client } = await createClient({ apiUrl, dir, profile: gOpts.profile });
					const agent = await performAgentCreation(client, dirs, profile, {
						name: opts.agentName,
						humanOversight: opts.humanOversight,
						unlisted: opts.unlisted,
						exposure,
						verifyIdentity:
							opts.verifyIdentity || Boolean(opts.svid) || hasSpiffeEndpoint(),
						svid: opts.svid,
					});

					// Recomputed from the key just written to this config dir, never
					// from the string the server sent back with the agent.
					const verification = compareVerificationWordsForAgent(
						dirs.configDir,
						agent.id,
						agent.verification_words,
					);

					// Output. The agent is created even if a requested SPIFFE
					// verification failed — print the creation result first, then surface
					// any verification error as a warning (creation success is never hidden
					// behind a verify failure).
					if (gOpts.json) {
						printJson({
							org_id: reg.org_id,
							org_words: reg.org_words,
							recovery_phrase_file: reg.phrase_path,
							agent,
							verification,
							poll_url: agent.poll_url,
							identity: agent.identity,
							identity_error: agent.identityError,
							config_dir: dir.shown,
							owner_dir: dirs.ownerDir,
						});
					} else {
						printTable([
							toAgentRow(agent, { includeCard: true, verification }),
						]);
						console.log(`Org verification words: ${reg.org_words}`);
						console.log(
							`\nAgent '${agent.name}' created — reachable at ${agent.handle}`,
						);
						announceExposure(agent, exposure);
						for (const line of verificationWordsLines(verification)) {
							console.log(line);
						}
						if (agent.poll_url) {
							console.log(`Poll URL: ${agent.poll_url}`);
						}
						if (agent.identity) {
							console.log(
								`SPIFFE identity verified: ${agent.identity.spiffe_id} ` +
									`(trust tier ${agent.identity.trust_tier})`,
							);
						}
					}
					const note = opsNameNote(agent.name);
					if (note) (gOpts.json ? console.error : console.log)(note);
					if (agent.identityError) {
						printError(
							`Agent created, but SPIFFE identity verification failed: ${agent.identityError}\n` +
								`Retry with: rine verify-identity --agent ${agent.id} --svid <jwt>`,
						);
						process.exitCode = 1;
					}
				},
			),
		);
}
