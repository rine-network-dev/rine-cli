import * as fs from "node:fs";
import { dirname } from "node:path";
import {
	ADOPT_COMMAND,
	formatError,
	identityStoreDir,
	recordBoundDir,
} from "@rine-network/core";
import { entryAt } from "../fs-entry.js";
import {
	claimProjectEntry,
	linkProject,
	projectLinkToMake,
	requireLinkSupport,
	storeEntryDir,
	writeIdentityMarkers,
} from "../identity-files.js";
import { printError } from "../output.js";

/** What is to be made: the identity `name`, and for `--here` the project's `.rine` link to it. */
interface Target {
	name: string;
	link?: string;
}

/** What {@link makeDir} made: the store entry, and for `--here` the first dir above it it had to make, if any. */
interface MadeDir {
	store: string;
	above?: string;
}

const taken = (path: string) => entryAt(path) !== undefined;

/** Where the identity is made, refusing a place that is taken. */
export function targetFor(name: string, here: boolean | undefined): Target {
	if (here) {
		requireLinkSupport("--here", name);
		const link = projectLinkToMake();
		if (taken(link))
			throw new Error(`${link} already exists. Remove or move it first.`);
		return { name, link };
	}
	const store = storeEntryDir(name);
	if (taken(store)) {
		throw new Error(`An identity named '${name}' already exists at ${store}`);
	}
	return { name };
}

/**
 * Make the store entry (for `--here`, a project entry of its own) and, for
 * `--here`, link the project to it; neither is left half made.
 */
export function makeDir(target: Target): MadeDir {
	const above = fs.mkdirSync(identityStoreDir(), { recursive: true, mode: 0o700 });
	if (target.link === undefined) {
		const store = storeEntryDir(target.name);
		fs.mkdirSync(store, { mode: 0o700 });
		return { store };
	}
	const store = claimProjectEntry(target.name);
	try {
		const unlisted = linkProject(store, target.link);
		if (unlisted !== undefined) printError(unlisted);
	} catch (error) {
		fs.rmdirSync(store);
		throw error;
	}
	return { store, above };
}

/**
 * Undo {@link makeDir} when making the identity failed before it held any keys
 * worth keeping. For `--here`, the dirs it made above the entry go too, while
 * they are empty, so a failed `--here` leaves nothing behind.
 */
export function unmakeDir(target: Target, made: MadeDir): void {
	// rmSync refuses a link to a dir, and a link already gone must not mask the original error.
	if (target.link !== undefined && entryAt(target.link) !== undefined) fs.unlinkSync(target.link);
	fs.rmSync(made.store, { recursive: true, force: true });
	if (made.above === undefined) return;
	try {
		for (let at = identityStoreDir(); ; at = dirname(at)) {
			fs.rmdirSync(at);
			if (at === made.above) return;
		}
	} catch {
		// Something else now lives there, so it stays.
	}
}

/**
 * Mark the new identity in `store` and, for `--here`, record the project link.
 * The store entry holds the keys, so with `--here` a failure of either step keeps
 * the entry and the link and says how to finish; returns whether the link is
 * recorded. Without `--here` a failure throws.
 */
export function settle(
	target: Target,
	store: string,
	markers: { handle?: string | null; ownerDir?: string },
	confirm: string,
): boolean {
	try {
		writeIdentityMarkers(store, markers);
		if (target.link !== undefined) recordBoundDir(target.link);
		return true;
	} catch (error) {
		if (target.link === undefined) throw error;
		printError(
			`${target.link} holds the new identity and its keys, but recording it as yours failed: ${formatError(error)}\nOnce that is fixed, run here: ${ADOPT_COMMAND} --confirm ${confirm}`,
		);
		process.exitCode = 1;
		return false;
	}
}
