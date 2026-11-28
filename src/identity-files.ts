import * as fs from "node:fs";
import { join } from "node:path";
import {
	DEFAULT_PROFILE,
	type IdentityFile,
	IdentityFileError,
	PROFILES_FILE,
	PROJECT_ENTRY_PREFIX,
	getProfile,
	identityStoreDir,
	projectLinkPath,
	projectLinkRefusal,
	readIdentityFile,
	writeIdentityFile,
} from "@rine-network/core";
import { excludeFromGit } from "./git-exclude.js";

/** Where the named identity lives in the store. */
export function storeEntryDir(name: string): string {
	return join(identityStoreDir(), name);
}

/** The names in the identity store: its directories, sorted. A missing store is empty. */
export function storeNames(): string[] {
	try {
		return fs
			.readdirSync(identityStoreDir(), { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map((entry) => entry.name)
			.sort();
	} catch {
		return [];
	}
}

/** The project `.rine` to make: where the walk reads it, refused where the walk never would (your home directory). */
export function projectLinkToMake(): string {
	const refusal = projectLinkRefusal();
	if (refusal !== undefined) throw new Error(refusal);
	return projectLinkPath();
}

/**
 * Refuse, where a project link cannot be made (Windows grants no symbolic link by
 * default), naming how to use the store entry `name` instead. `what` is the act refused.
 */
export function requireLinkSupport(what: string, name: string): void {
	if (process.platform !== "win32") return;
	throw new Error(
		`${what} needs a symbolic link, which Windows does not grant by default. Point this shell at the identity instead: set RINE_CONFIG_DIR=%USERPROFILE%\\.config\\rine-ids\\${name}`,
	);
}

/**
 * Make a free store entry for a project's own identity named `name`:
 * `project.<name>`, or `project.<name>-2`, `-3`, … when that is taken. Making it
 * is the claim, so two runs racing for one name each get their own entry.
 */
export function claimProjectEntry(name: string): string {
	for (let n = 1; ; n++) {
		const entry = storeEntryDir(`${PROJECT_ENTRY_PREFIX}${n === 1 ? name : `${name}-${n}`}`);
		try {
			fs.mkdirSync(entry, { mode: 0o700 });
			return entry;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
		}
	}
}

/**
 * Link `link` to the store entry `store`, the way every project `.rine` is made,
 * and keep it out of git. Returns what to tell the user when it could not be
 * kept out of git.
 */
export function linkProject(store: string, link: string): string | undefined {
	fs.symlinkSync(store, link, "dir");
	return excludeFromGit(link);
}

/**
 * `identity.json` when it is readable; a missing or malformed file reads as none.
 * A project folder is read with `readProjectIdentityFile`, which refuses a linked file.
 */
export function readIdentityLoosely(
	dir: string,
	read: (dir: string) => IdentityFile | undefined = readIdentityFile,
): IdentityFile | undefined {
	try {
		return read(dir);
	} catch (error) {
		if (error instanceof IdentityFileError) return undefined;
		throw error;
	}
}

/** The agent the dir's `default` profile names, from the profile file alone. */
export function defaultAgentId(dir: string): string | null {
	return getProfile(dir, DEFAULT_PROFILE)?.agent_id ?? null;
}

/** Whether the dir holds a `profiles.json`, that is, an identity was ever set up in it. */
export function isRegistered(dir: string): boolean {
	return fs.existsSync(join(dir, PROFILES_FILE));
}

/**
 * Mark an identity-store entry: its `identity.json` (the real path it is at, so a
 * copy elsewhere names where it came from) and a `.gitignore` that keeps every file
 * of it out of a repository should the store sit in one. An adopted identity keeps
 * its `createdAt`.
 */
export function writeIdentityMarkers(
	dir: string,
	identity: { handle?: string | null; ownerDir?: string; createdAt?: string },
): void {
	writeIdentityFile(dir, {
		home: fs.realpathSync(dir),
		created_at: identity.createdAt ?? new Date().toISOString(),
		...(identity.handle ? { handle: identity.handle } : {}),
		...(identity.ownerDir !== undefined && { owner_dir: identity.ownerDir }),
	});
	writeIgnoreAll(dir);
}

/** A `.gitignore` in `dir` that keeps every file of it out of git. */
export function writeIgnoreAll(dir: string): void {
	fs.writeFileSync(join(dir, ".gitignore"), "*\n", { mode: 0o600 });
}
