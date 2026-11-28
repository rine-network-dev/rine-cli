import * as fs from "node:fs";
import {
	type ConfigDir,
	type ConfigDirSource,
	DEFAULT_PROFILE,
	type IdentityFile,
	getProfile,
	resolveConfigDir,
} from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { authDirsOf } from "../dirs.js";
import {
	defaultAgentId,
	isRegistered,
	readIdentityLoosely,
	storeEntryDir,
	storeNames,
} from "../identity-files.js";
import { printJson, printTable } from "../output.js";
import { dirFactRows, dirFacts } from "./whoami-fields.js";

/** Where an identity in the store sits when it is not the one this process acts from. */
const STORE_SOURCE = "store";
type ListedSource = ConfigDirSource | typeof STORE_SOURCE;

interface ListedIdentity {
	name: string | null;
	path: string;
	source: ListedSource;
	handle: string | null;
	agent_id: string | null;
	registered: boolean;
	current: boolean;
}

function realOrSelf(path: string): string {
	try {
		return fs.realpathSync(path);
	} catch {
		return path;
	}
}

/** The target of `.rine` when the current dir is a symlink (a bound identity). */
function bindTarget(dir: string): string | undefined {
	try {
		return fs.lstatSync(dir).isSymbolicLink()
			? fs.readlinkSync(dir)
			: undefined;
	} catch {
		return undefined;
	}
}

/** A listed identity shown at `path`, its files read at `readAt`. */
function listedFrom(
	name: string | null,
	path: string,
	source: ListedSource,
	current: boolean,
	readAt: string = path,
): ListedIdentity {
	return {
		name,
		path,
		source,
		handle: readIdentityLoosely(readAt)?.handle ?? null,
		agent_id: defaultAgentId(readAt),
		registered: isRegistered(readAt),
		current,
	};
}

/** The store's identities and the dir this process acts from, with no request and no root read. */
function listIdentities(dir: ConfigDir): ListedIdentity[] {
	const here = realOrSelf(dir.path);
	let currentListed = false;
	const entries = storeNames().map((name) => {
		const path = storeEntryDir(name);
		const current = realOrSelf(path) === here;
		currentListed ||= current;
		return listedFrom(
			name,
			current ? dir.shown : path,
			current ? dir.source : STORE_SOURCE,
			current,
			path,
		);
	});
	return currentListed
		? entries
		: [listedFrom(null, dir.shown, dir.source, true, dir.path), ...entries];
}

export function registerIdentityShow(
	identity: Command,
	program: Command,
): void {
	identity
		.command("show")
		.description(
			"Show which identity this directory acts as, and where it came from",
		)
		.action(
			withErrorHandler(program, (gOpts) => {
				const dir = resolveConfigDir();
				const facts = dirFacts(authDirsOf(dir), dir, gOpts.profile);
				const profile = getProfile(dir.path, gOpts.profile ?? DEFAULT_PROFILE);
				const file: IdentityFile | undefined = readIdentityLoosely(dir.path);
				const boundTo = bindTarget(dir.shown);
				if (gOpts.json) {
					printJson({
						...facts,
						handle: file?.handle ?? null,
						org_id: profile?.org_id ?? null,
						bound_to: boundTo ?? null,
					});
					return;
				}
				printTable([
					...dirFactRows(facts),
					{ Field: "Agent", Value: facts.tiers.agent ?? "-" },
					{ Field: "Handle", Value: file?.handle ?? "-" },
					{ Field: "Org", Value: profile?.org_id ?? "-" },
					...(boundTo === undefined
						? []
						: [{ Field: "Bound to", Value: boundTo }]),
				]);
			}),
		);
}

export function registerIdentityList(
	identity: Command,
	program: Command,
): void {
	identity
		.command("list")
		.description("List the named identities on this machine and the one in use")
		.action(
			withErrorHandler(program, (gOpts) => {
				const identities = listIdentities(resolveConfigDir());
				if (gOpts.json) {
					printJson({ identities });
					return;
				}
				printTable(
					identities.map((entry) => ({
						Name: entry.name ?? "-",
						Path: entry.path,
						Source: entry.source,
						Handle: entry.handle ?? "-",
						Agent: entry.agent_id ?? "-",
						Registered: entry.registered ? "yes" : "no",
						Current: entry.current ? "*" : "",
					})),
				);
			}),
		);
}
