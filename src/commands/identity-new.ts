import {
	type AgentRead,
	type ConfigDir,
	DEFAULT_PROFILE,
	type GroupReseat,
	formatError,
	hasRoot,
	performAgentCreation,
	readBoundDirs,
	resolveApiUrl,
	resolveConfigDir,
} from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { custodyDirsOf } from "../dirs.js";
import { readIdentityLoosely } from "../identity-files.js";
import { printJson, printTable } from "../output.js";
import { buildTierClient } from "../tier-client.js";
import type { GlobalOpts } from "../types.js";
import {
	TWO_DIRS_NOTICE,
	noRootRefusal,
	restoreAgent,
} from "./identity-restore.js";
import { type NewOrgOptions, registerNewOrg } from "./identity-new-org.js";
import {
	type NewOptions,
	OrgChoice,
	checkFlags,
} from "./identity-new-flags.js";
import { makeDir, settle, targetFor, unmakeDir } from "./identity-store-entry.js";

interface Made {
	agent: AgentRead;
	ownerDir?: string;
	orgId?: string;
	closedGroups?: GroupReseat[];
}

async function makeIdentity(
	gOpts: GlobalOpts,
	name: string,
	target: string,
	opts: NewOptions,
	newOrg: NewOrgOptions | undefined,
	source: ConfigDir,
): Promise<Made> {
	if (newOrg !== undefined) {
		const { dirs, client, orgId } = await registerNewOrg(
			target,
			newOrg,
			gOpts.json,
		);
		try {
			const agent = await performAgentCreation(client, dirs, DEFAULT_PROFILE, {
				name,
				into: target,
			});
			return { agent, ownerDir: dirs.ownerDir, orgId };
		} catch (error) {
			const reason = formatError(error);
			throw new Error(
				`${reason}\nThe org is registered and its root is kept in ${dirs.ownerDir}; recover the agent from there.`,
			);
		}
	}
	const current = custodyDirsOf(source);
	if (!hasRoot(current.ownerDir))
		throw new Error(noRootRefusal(current.ownerDir));
	const client = buildTierClient({
		dirs: current,
		apiUrl: resolveApiUrl(),
		profile: gOpts.profile,
	}).client.asAdmin();
	const ownerDir = readIdentityLoosely(current.configDir)?.owner_dir;
	if (opts.agent !== undefined) {
		const restored = await restoreAgent(
			client,
			{ dir: source, ownerDir: current.ownerDir },
			target,
			opts.agent,
			opts.move === true,
		);
		return {
			agent: restored.agent,
			ownerDir,
			closedGroups: restored.closedGroups,
		};
	}
	const agent = await performAgentCreation(client, current, DEFAULT_PROFILE, {
		name,
		into: target,
	});
	return { agent, ownerDir };
}

function report(
	gOpts: GlobalOpts,
	name: string,
	path: string,
	made: Made,
	opts: NewOptions,
	bound: boolean,
): void {
	const { agent } = made;
	if (gOpts.json) {
		printJson({
			name,
			path,
			agent_id: agent.id,
			handle: agent.handle,
			org_id: made.orgId ?? null,
			owner_dir: made.ownerDir ?? null,
			closed_groups: made.closedGroups ?? [],
			...(!bound && { bound: false }),
		});
		return;
	}
	printTable([
		{ Field: "Identity", Value: name },
		{ Field: "Path", Value: path },
		{ Field: "Agent", Value: agent.handle ?? agent.name },
		{ Field: "Agent ID", Value: agent.id },
	]);
	if (opts.agent !== undefined && !opts.move) console.log(TWO_DIRS_NOTICE);
	if (!opts.here)
		console.log(`Use it in a project with: rine identity bind ${name}`);
}

export function registerIdentityNew(identity: Command, program: Command): void {
	identity
		.command("new <name>")
		.description(
			"Make a named identity: a new agent under this org, or under a new org",
		)
		.option("--here", "also bind it here: link ./.rine of this project to it")
		.option(
			"--org <which>",
			`'${OrgChoice.New}' registers a new org for this identity`,
		)
		.option("--email <email>", "contact email, for --org new")
		.option("--org-name <name>", "name of the new org, for --org new")
		.option("--slug <slug>", "slug of the new org, for --org new")
		.option(
			"--agent <existing>",
			"take over an existing agent (id, handle or name) instead of creating one",
		)
		.option(
			"--move",
			"with --agent: also remove its keys from the directory you run this in",
		)
		.action(
			withErrorHandler(
				program,
				async (gOpts, name: string, opts: NewOptions) => {
					const newOrg = checkFlags(name, opts);
					const target = targetFor(name, opts.here);
					// A registry that cannot be read refuses before any server or key work.
					if (opts.here) readBoundDirs();
					const source = resolveConfigDir();
					const dir = makeDir(target);
					let made: Made;
					try {
						made = await makeIdentity(
							gOpts,
							name,
							dir.store,
							opts,
							newOrg,
							source,
						);
					} catch (error) {
						unmakeDir(target, dir);
						throw error;
					}
					// From here the store entry holds the identity's keys, so no failure removes it.
					const bound = settle(
						target,
						dir.store,
						{ handle: made.agent.handle, ownerDir: made.ownerDir },
						made.agent.handle ?? made.agent.id,
					);
					report(gOpts, name, target.link ?? dir.store, made, opts, bound);
				},
			),
		);
}
