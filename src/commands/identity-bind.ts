import * as fs from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { IDENTITY_FILE, forgetBoundDir, linksToProjectEntry, projectLinkPath, recordBoundDir } from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { entryAt, linkTarget } from "../fs-entry.js";
import {
	linkProject,
	projectLinkToMake,
	readIdentityLoosely,
	requireLinkSupport,
	storeEntryDir,
} from "../identity-files.js";
import { printError, printMutationOk } from "../output.js";
import { checkName } from "./identity-new-flags.js";

/**
 * Whether `.rine` at `link` holds the project's own identity: a real folder, or
 * a link to a project's own store entry (`identity new --here` or `adopt` made
 * it), which bind and unbind leave alone.
 */
function holdsOwnIdentity(link: string, existing: fs.Stats): boolean {
	return !existing.isSymbolicLink() || linksToProjectEntry(link);
}

/** How the `.rine` at `link`, which {@link holdsOwnIdentity}, holds it: as a real folder or as a link to its own entry. */
function ownIdentityHeld(link: string, existing: fs.Stats): string {
	return existing.isSymbolicLink()
		? `${link} links to this project's own identity`
		: `${link} is a real directory holding its own identity`;
}

export function registerIdentityBind(
	identity: Command,
	program: Command,
): void {
	identity
		.command("bind <name>")
		.description("Make this directory use a named identity (links .rine to it)")
		.action(
			withErrorHandler(program, (gOpts, name: string) => {
				checkName(name);
				requireLinkSupport("Binding", name);
				const store = storeEntryDir(name);
				if (!fs.statSync(store, { throwIfNoEntry: false })?.isDirectory()) {
					throw new Error(
						`No identity named '${name}' in ${store}. Make it with: rine identity new ${name}`,
					);
				}
				if (readIdentityLoosely(store) === undefined) {
					throw new Error(
						`'${name}' in ${store} has no readable ${IDENTITY_FILE}, so a project would ignore it. Make it with: rine identity new ${name}`,
					);
				}
				const link = projectLinkToMake();
				const existing = entryAt(link);
				if (existing !== undefined && holdsOwnIdentity(link, existing)) {
					throw new Error(
						`${ownIdentityHeld(link, existing)}. Move it away if you want to bind '${name}' here.`,
					);
				}
				if (existing !== undefined) {
					if (linkTarget(link) === fs.realpathSync(store)) {
						recordBoundDir(link);
						printMutationOk(`${link} already uses '${name}'`, gOpts.json);
						return;
					}
					const other = resolve(dirname(link), fs.readlinkSync(link));
					const agent = readIdentityLoosely(other)?.handle ?? "unknown agent";
					throw new Error(
						`${link} already uses the identity '${basename(other)}' (agent ${agent}). Run \`rine identity unbind\` here, then \`rine identity bind ${name}\`.`,
					);
				}
				const unlisted = linkProject(store, link);
				if (unlisted !== undefined) printError(unlisted);
				try {
					recordBoundDir(link);
				} catch (error) {
					fs.unlinkSync(link);
					throw error;
				}
				printMutationOk(`${link} now uses '${name}'`, gOpts.json);
			}),
		);
}

export function registerIdentityUnbind(
	identity: Command,
	program: Command,
): void {
	identity
		.command("unbind")
		.description(
			"Stop this directory using a named identity (removes the .rine link)",
		)
		.action(
			withErrorHandler(program, (gOpts) => {
				const link = projectLinkPath();
				const existing = entryAt(link);
				if (existing === undefined) {
					printMutationOk(
						"Nothing to unbind: this directory has no .rine",
						gOpts.json,
					);
					return;
				}
				if (holdsOwnIdentity(link, existing)) {
					throw new Error(
						`${ownIdentityHeld(link, existing)}, not a link to a named one. It is left as it is.`,
					);
				}
				// Forgotten first: a busy registry lock fails the unbind with the link still in place.
				forgetBoundDir(link);
				fs.unlinkSync(link);
				printMutationOk(
					`Removed ${link}; the identity itself is kept`,
					gOpts.json,
				);
			}),
		);
}
