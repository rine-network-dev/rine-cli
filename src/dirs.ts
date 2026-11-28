import {
	AdminTierUnavailableError,
	type AuthDirs,
	type ConfigDir,
	type CustodyDirs,
	agentOnlyFromEnv,
	resolveConfigDir,
	resolveOwnerDir,
} from "@rine-network/core";

/**
 * The config dir's files and the owner dir that holds the org root: what the
 * commands that read the org root (the Admin tier) take.
 */
export function custodyDirsOf(dir: ConfigDir): CustodyDirs {
	return { configDir: dir.path, ownerDir: resolveOwnerDir(dir) };
}

/**
 * What a command signs from: the runtime dir alone under `RINE_AGENT_ONLY`, else
 * the custody dirs.
 */
export function authDirsOf(dir: ConfigDir): AuthDirs {
	return agentOnlyFromEnv() ? { configDir: dir.path, agentOnly: true } : custodyDirsOf(dir);
}

/** {@link custodyDirsOf} for the dir the environment resolves, for a command that shows nothing of it. */
export function resolveCustodyDirs(): CustodyDirs {
	return custodyDirsOf(resolveConfigDir());
}

/** {@link authDirsOf} for the dir the environment resolves, for a command that shows nothing of it. */
export function resolveDirs(): AuthDirs {
	return authDirsOf(resolveConfigDir());
}

/** The dirs of an org-level command: the owner dir holds `root.key`. Throws under `RINE_AGENT_ONLY`. */
export function custodyOf(dirs: AuthDirs): CustodyDirs {
	if (dirs.agentOnly === true) throw new AdminTierUnavailableError();
	return dirs;
}
