import {
	AGENT_ONLY_ENV,
	type AuthDirs,
	type ConfigDir,
	type ConfigDirSource,
	type RefusedProjectDir,
	type Tiers,
	checkIdentityCopy,
	describeTiers,
} from "@rine-network/core";

/** What `whoami` and `identity show` both say about a config dir, read from its files only. */
export interface DirFacts {
	/** Where the dir's files are read: the real path. */
	config_dir: string;
	/** The dir as found, which a project link shows differently from the entry it leads to. */
	config_dir_shown: string;
	source: ConfigDirSource;
	tiers: Tiers;
	/** Present (true) when this process signs as its own agent and never as the org. */
	agent_only?: true;
	/** Where this dir was copied from, when it is a copy. */
	copied_from?: string;
	/** Project `.rine` dirs the resolution skipped, each with the reason; absent when none. */
	refused_project_dirs?: RefusedProjectDir[];
}

/** `dir.path` is where the config dir's files are read; `dir.shown` is the dir as found, which is what the table shows. */
export function dirFacts(
	dirs: AuthDirs,
	dir: ConfigDir,
	profile: string | undefined,
): DirFacts {
	const copy = checkIdentityCopy(dirs.configDir);
	const refused = dir.refused ?? [];
	return {
		config_dir: dir.path,
		config_dir_shown: dir.shown,
		source: dir.source,
		tiers: describeTiers(dirs, profile),
		...(dirs.agentOnly === true && { agent_only: true as const }),
		...(copy !== undefined && { copied_from: copy.copiedFrom }),
		...(refused.length > 0 && { refused_project_dirs: [...refused] }),
	};
}

const AGENT_ONLY_MODE = `agent-only (${AGENT_ONLY_ENV}): this process signs as its own agent and never as the org`;

type Row = { Field: string; Value: string };

/** Where the dir is and why it was chosen: the rows even a dir with no identity can print. */
export function locationRows(facts: DirFacts): Row[] {
	return [
		{ Field: "Config dir", Value: facts.config_dir_shown },
		...(facts.config_dir === facts.config_dir_shown
			? []
			: [{ Field: "Stored at", Value: facts.config_dir }]),
		{ Field: "Source", Value: facts.source },
		...(facts.refused_project_dirs ?? []).map(
			({ dir, reason, copied_from, also_bound_at }) => ({
				Field: "Skipped",
				Value: `${dir} (${reason}${copied_from === undefined ? "" : `; copied from ${copied_from}`}${also_bound_at === undefined ? "" : `; also bound at ${also_bound_at}`})`,
			}),
		),
	];
}

/** The rows `whoami` and `identity show` both print for {@link DirFacts}. */
export function dirFactRows(facts: DirFacts): Row[] {
	return [
		...locationRows(facts),
		...(facts.agent_only === true ? [{ Field: "Mode", Value: AGENT_ONLY_MODE }] : []),
		{ Field: "Admin", Value: facts.tiers.admin ?? "-" },
		...(facts.copied_from === undefined
			? []
			: [{ Field: "Copied from", Value: facts.copied_from }]),
	];
}
