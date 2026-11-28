import * as fs from "node:fs";
import {
	ProjectDirRefusalCode,
	describeProjectDirIdentity,
	loadOrgFromOwner,
	ownedByUs,
	projectDirIdentity,
	readBoundDirs,
	readProjectIdentityFile,
	recordBoundDir,
	resolveConfigDir,
} from "@rine-network/core";
import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import {
	readIdentityLoosely,
	writeIdentityMarkers,
} from "../identity-files.js";
import { printJson, printSuccess } from "../output.js";
import { moveIntoStore } from "./identity-adopt-move.js";

/** What adopting cannot fix: someone else's folder, one others can write to, or a link out of the store. */
const NotFixableByAdopt: readonly ProjectDirRefusalCode[] = [
	ProjectDirRefusalCode.ForeignOwner,
	ProjectDirRefusalCode.Writable,
	ProjectDirRefusalCode.NotInStore,
];

const ADOPT_WARNING =
	"Adopt only a folder you made yourself: from now on this agent acts as the identity in it.";

/** The org whose root `ownerDir` holds, or undefined when it holds none or a corrupt one. */
function rootOrgOf(ownerDir: string): string | undefined {
	try {
		return loadOrgFromOwner(ownerDir)?.orgId;
	} catch {
		return undefined;
	}
}

/**
 * Whether a recorded owner dir is one to keep: it exists, it is ours, and it
 * holds the root of the org the folder's profile names (a planted hint naming
 * the user's own owner dir of another org is dropped).
 */
function soundOwnerDir(
	ownerDir: string | undefined,
	orgId: string | undefined,
): ownerDir is string {
	if (ownerDir === undefined || orgId === undefined) return false;
	const stat = fs.lstatSync(ownerDir, { throwIfNoEntry: false });
	return (
		stat?.isDirectory() === true &&
		ownedByUs(stat) &&
		rootOrgOf(ownerDir) === orgId
	);
}

interface AdoptOptions {
	confirm?: string;
}

export function registerIdentityAdopt(
	identity: Command,
	program: Command,
): void {
	identity
		.command("adopt")
		.description(
			"Accept the project .rine this directory skipped as yours, recording where it is",
		)
		.option(
			"--confirm <handle>",
			"the handle the folder names (its agent id when it names no handle); required",
		)
		.action(
			withErrorHandler(program, (gOpts, opts: AdoptOptions) => {
				// An unreadable registry cannot record the folder, so say so before touching it.
				readBoundDirs();
				const skipped = resolveConfigDir().refused?.[0];
				if (skipped === undefined) {
					throw new Error(
						"Nothing to adopt: no project .rine was skipped here.",
					);
				}
				const { dir, code, reason } = skipped;
				if (NotFixableByAdopt.includes(code)) {
					throw new Error(
						`Refusing to adopt ${dir}: ${reason}. Fix its owner and permissions first (mode 0700, yours), or bind a named identity.`,
					);
				}
				const named = projectDirIdentity(dir);
				const names = describeProjectDirIdentity(named);
				const expected = named.handle ?? named.agentId;
				if (expected === undefined) {
					throw new Error(
						`Refusing to adopt ${dir}: it names no agent (${names}).`,
					);
				}
				if (opts.confirm !== expected) {
					throw new Error(
						`Refusing to adopt ${dir} without --confirm naming the identity it holds: ${names}. ${ADOPT_WARNING}`,
					);
				}
				const known = readIdentityLoosely(dir, readProjectIdentityFile);
				const keepOwner = soundOwnerDir(known?.owner_dir, named.orgId);
				if (!fs.lstatSync(dir).isSymbolicLink()) moveIntoStore(dir, named);
				writeIdentityMarkers(dir, {
					handle: known?.handle,
					ownerDir: keepOwner ? known?.owner_dir : undefined,
					createdAt: known?.created_at,
				});
				recordBoundDir(dir);
				if (gOpts.json) {
					printJson({
						ok: true,
						dir,
						handle: named.handle ?? null,
						agent_id: named.agentId ?? null,
						org_id: named.orgId ?? null,
						owner_dir_kept: keepOwner,
					});
					return;
				}
				const dropped =
					known?.owner_dir !== undefined && !keepOwner
						? " Dropped its owner dir hint: that dir is not yours or holds no root of its org."
						: "";
				printSuccess(
					`Adopted ${dir} at ${fs.realpathSync(dir)}: it acts as ${names}.${dropped} ${ADOPT_WARNING}`,
				);
			}),
		);
}
