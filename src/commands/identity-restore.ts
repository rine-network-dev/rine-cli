import {
	type AgentRead,
	type ConfigDir,
	type GroupReseat,
	type HttpClient,
	findOrgAgent,
	loadOrgFromOwner,
	removeAgentKeys,
	restoreAgentInto,
} from "@rine-network/core";
import { defaultAgentId } from "../identity-files.js";

/** The directory an agent is taken over from, and the owner dir that holds the org root. */
export interface MoveSource {
	dir: ConfigDir;
	ownerDir: string;
}

export const TWO_DIRS_NOTICE =
	"Two directories now hold this agent. Running both at once corrupts its group state: use one, " +
	"or move the agent instead with --move.";

export function noRootRefusal(ownerDir: string): string {
	return (
		`There is no org root in ${ownerDir}, so nothing here can create or restore an agent. Point RINE_OWNER_DIR at the directory that holds root.key, or use --org new.`
	);
}

/** Refuse a `--move` that would leave the source dir without an identity. */
export function assertMovable(dir: ConfigDir, agent: AgentRead): void {
	if (defaultAgentId(dir.path) === agent.id) {
		throw new Error(
			`${dir.shown} acts as ${agent.name} through its default profile, so moving it would leave that directory with no identity.`,
		);
	}
}

/**
 * Take over an existing agent in `target`: its keys are re-derived from the org
 * root and checked against the server, never copied from another dir, and its
 * closed-group seats are taken again.
 */
export async function restoreAgent(
	client: HttpClient,
	source: MoveSource,
	target: string,
	ref: string,
	move: boolean,
): Promise<{ agent: AgentRead; closedGroups: GroupReseat[] }> {
	const org = loadOrgFromOwner(source.ownerDir);
	if (org === undefined) throw new Error(noRootRefusal(source.ownerDir));
	const agent = await findOrgAgent(client, ref);
	if (move) assertMovable(source.dir, agent);
	const { closedGroups } = await restoreAgentInto(client, org, target, agent);
	if (move) removeAgentKeys(source.dir.path, agent.id);
	return { agent, closedGroups };
}
