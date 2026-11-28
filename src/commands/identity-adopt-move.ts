// Adopting a real project `.rine` folder: its files are copied into the identity
// store and a link takes the folder's place, the layout `rine identity new --here`
// makes. Only plain files and folders the user owns are carried over, so a planted
// folder cannot bring a link back into the repository with it.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join, relative } from "node:path";
import { IDENTITY_FILE, formatError, identityStoreDir, ownedByUs, writableByOthers } from "@rine-network/core";
import { entryAt } from "../fs-entry.js";
import {
	claimProjectEntry,
	linkProject,
	requireLinkSupport,
	writeIgnoreAll,
} from "../identity-files.js";
import { printError } from "../output.js";

/** A store name that is one plain path component. */
const STORE_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

const OWNER_RWX = 0o700;

/** Why `path` (inside the folder `root`) cannot be carried into the store, or undefined when it can. */
function unsafe(root: string, path: string, stat: fs.Stats): string | undefined {
	const at = relative(root, path) || ".";
	if (stat.isSymbolicLink()) return `${at} is a symbolic link`;
	if (!stat.isFile() && !stat.isDirectory()) return `${at} is not a plain file or folder`;
	if (!ownedByUs(stat)) return `${at} is owned by another user`;
	if (writableByOthers(stat)) return `${at} is writable by its group or by others`;
	if (stat.isDirectory() && (stat.mode & OWNER_RWX) !== OWNER_RWX) return `${at} is not fully accessible to you`;
	return undefined;
}

/**
 * Copy the folder `root` to `to`, walking it with `lstat`: regular files keep
 * their modes, folders are 0700, and anything {@link unsafe} refuses throws.
 */
function copyChecked(root: string, from: string, to: string): void {
	const stat = fs.lstatSync(from);
	const why = unsafe(root, from, stat);
	if (why !== undefined) {
		throw new Error(
			`Refusing to adopt ${root}: ${why}. Only plain files and folders that are yours and not writable by others are adopted.`,
		);
	}
	if (stat.isFile()) {
		fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
		fs.chmodSync(to, stat.mode & 0o777);
		return;
	}
	fs.mkdirSync(to, { mode: 0o700 });
	for (const name of fs.readdirSync(from)) {
		if (from === root && rewrittenOnAdopt(from, name)) continue;
		copyChecked(root, join(from, name), join(to, name));
	}
}

/** A linked top-level `identity.json`: adopt reads it as none and writes a fresh one, so it is left behind. */
function rewrittenOnAdopt(root: string, name: string): boolean {
	return name === IDENTITY_FILE && entryAt(join(root, name))?.isSymbolicLink() === true;
}

/**
 * Move the real folder `dir` into the identity store and leave a link in its
 * place. The entry is a project entry of its own, named after the handle's local
 * part, or the agent id when that is no usable name. The folder is copied to a
 * temp sibling in the store, renamed into place, linked, and only then removed;
 * any failure before the link stands removes the copy and puts the folder back.
 * While it waits to be removed, the folder sits in a dir whose `.gitignore`
 * keeps it out of git, so an adopt that is stopped there leaves nothing to commit.
 */
export function moveIntoStore(
	dir: string,
	named: { handle?: string; agentId?: string },
): void {
	const name = [named.handle?.split("@")[0], named.agentId].find(
		(candidate): candidate is string => candidate !== undefined && STORE_NAME.test(candidate),
	);
	if (name === undefined) {
		throw new Error(`Refusing to adopt ${dir}: neither its handle nor its agent id can name an identity in the store.`);
	}
	requireLinkSupport("Adopting a folder", name);
	const tag = randomBytes(6).toString("hex");
	const copy = join(identityStoreDir(), `.adopting-${name}-${tag}`);
	const aside = `${dir}.adopting-${tag}`;
	fs.mkdirSync(identityStoreDir(), { recursive: true, mode: 0o700 });
	const store = claimProjectEntry(name);
	let movedAside = false;
	try {
		copyChecked(dir, dir, copy);
		fs.renameSync(copy, store);
		fs.mkdirSync(aside, { mode: 0o700 });
		writeIgnoreAll(aside);
		fs.renameSync(dir, join(aside, "rine"));
		movedAside = true;
		const unlisted = linkProject(store, dir);
		if (unlisted !== undefined) printError(unlisted);
	} catch (error) {
		if (movedAside) fs.renameSync(join(aside, "rine"), dir);
		fs.rmSync(aside, { recursive: true, force: true });
		fs.rmSync(copy, { recursive: true, force: true });
		fs.rmSync(store, { recursive: true, force: true });
		throw error;
	}
	try {
		fs.rmSync(aside, { recursive: true });
	} catch (error) {
		// The store holds the whole identity and the link stands, so adopting goes on.
		printError(
			`rine: could not remove the old folder ${aside} (${formatError(error)}); remove it yourself.`,
		);
	}
}
