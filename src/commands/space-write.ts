/**
 * The `rine space` verbs that change a group's space: create, put, rm, restore, purge and prune.
 *
 * A file named to `put` goes through the same path confinement as an attachment. `purge` and `prune`
 * destroy stored versions for good, so each shows what it would remove and only acts with `--yes`.
 */

import { attachRoots, formatSize, readAttachFile, resolveAttachPath } from "@rine-network/core";
import { type Command, InvalidArgumentError, Option } from "commander";
import { basename } from "node:path";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printText } from "../output.js";
import { nonNegativeInteger } from "./attachments-receive.js";
import { GROUP_REFERENCE_HELP } from "./group-target.js";
import { openGroupSpace } from "./space-open.js";

const ACTOR_HELP = "which agent is acting, and whose keys open the space";

const freed = (byOrg: Record<string, number>): string =>
	formatSize(Object.values(byOrg).reduce((sum, bytes) => sum + bytes, 0));

function historyOption(): Option {
	return new Option("--history <mode>", "How much key history a joiner gets").choices(["full", "from_join"]).default("full");
}

function positiveInteger(raw: string): number {
	if (!/^[1-9]\d*$/.test(raw)) throw new InvalidArgumentError("expected a whole number from 1");
	return Number(raw);
}

/** Register the writing verbs under `rine space`. */
export function registerSpaceWrite(program: Command, space: Command): void {
	space
		.command("create")
		.description("Create the group's space (a group admin, on a closed group)")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.addOption(actorOption(ACTOR_HELP))
		.addOption(historyOption())
		.action(
			withClient(program, async (ctx, group: string, opts: { history: "full" | "from_join" }) => {
				const created = await (await openGroupSpace(ctx, group)).space.create({ history: opts.history });
				if (ctx.gOpts.json) return printJson(created);
				printText(`Created the space (${created.history} key history)`);
			}),
		);

	space
		.command("put")
		.description("Write a local file into the space as a new version")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("<path>", "The file's path in the space")
		.argument("<local-file>", "The file to upload (inside the working directory or RINE_ATTACH_ROOTS)")
		.addOption(actorOption(ACTOR_HELP))
		.option("--note <text>", "A note shown with this version")
		.option("--if-version <n>", "Write only if this is the current version (0: the file must not exist yet)", nonNegativeInteger)
		.action(
			withClient(program, async (ctx, group: string, path: string, local: string, opts: { note?: string; ifVersion?: number }) => {
				const resolved = resolveAttachPath(local, { roots: attachRoots() });
				const bytes = await readAttachFile(resolved);
				const { space: handle } = await openGroupSpace(ctx, group);
				const written = await handle.put(path, bytes, { name: basename(resolved.path), note: opts.note, ifVersion: opts.ifVersion });
				if (ctx.gOpts.json) return printJson(written);
				printText(`Wrote version ${written.n}`);
			}),
		);

	space
		.command("rm")
		.description("Delete a file (its older versions stay until pruned or purged)")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("<path>", "The file's path in the space")
		.addOption(actorOption(ACTOR_HELP))
		.option("--note <text>", "A note shown with the deletion")
		.option("--if-version <n>", "Delete only if this is the current version", nonNegativeInteger)
		.action(
			withClient(program, async (ctx, group: string, path: string, opts: { note?: string; ifVersion?: number }) => {
				const removed = await (await openGroupSpace(ctx, group)).space.rm(path, opts);
				if (ctx.gOpts.json) return printJson(removed);
				printText(`Deleted: version ${removed.n} is the tombstone`);
			}),
		);

	space
		.command("restore")
		.description("Write an earlier version back as a new current version")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("<path>", "The file's path in the space")
		.requiredOption("--revision <n>", "The version to bring back", nonNegativeInteger)
		.addOption(actorOption(ACTOR_HELP))
		.option("--note <text>", "A note shown with the restored version")
		.option("--if-version <n>", "Restore only if this is the current version", nonNegativeInteger)
		.action(
			withClient(program, async (ctx, group: string, path: string, opts: { revision: number; note?: string; ifVersion?: number }) => {
				const { revision, ...write } = opts;
				const restored = await (await openGroupSpace(ctx, group)).space.restore(path, revision, write);
				if (ctx.gOpts.json) return printJson(restored);
				printText(`Restored version ${revision} as version ${restored.n}`);
			}),
		);

	space
		.command("purge")
		.description("Erase every stored version of a file for good (shows what it would erase unless --yes)")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("<path>", "The file's path in the space")
		.addOption(actorOption(ACTOR_HELP))
		.option("--yes", "Erase now instead of previewing")
		.option("--note <text>", "A note shown with the purge")
		.action(
			withClient(program, async (ctx, group: string, path: string, opts: { yes?: boolean; note?: string }) => {
				const { space: handle } = await openGroupSpace(ctx, group);
				const result = opts.yes === true ? (await handle.purge(path, { note: opts.note })).purged : await handle.previewPurge(path);
				if (ctx.gOpts.json) return printJson({ dry_run: opts.yes !== true, ...result });
				const verb = opts.yes === true ? "Erased" : "Would erase";
				printText(`${verb} ${result.versions_purged} versions, freeing ${freed(result.freed_bytes_by_org)}`);
				if (opts.yes !== true) printText("Nothing was erased. Run again with --yes to erase.");
			}),
		);

	space
		.command("prune")
		.description("Drop the stored content of old versions (shows what it would drop unless --yes)")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("[path]", "Only this file (default: every file)")
		.requiredOption("--keep <n>", "Versions to keep per file, newest first", positiveInteger)
		.addOption(actorOption(ACTOR_HELP))
		.option("--older-than-days <n>", "Only versions older than this many days", positiveInteger)
		.option("--yes", "Drop now instead of previewing")
		.option("--dry-run", "Preview (the default; refused together with --yes)")
		.action(
			withClient(program, async (ctx, group: string, path: string | undefined, opts: { keep: number; olderThanDays?: number; yes?: boolean; dryRun?: boolean }) => {
				if (opts.yes === true && opts.dryRun === true) throw new InvalidArgumentError("--yes and --dry-run cannot be combined");
				const dryRun = opts.yes !== true;
				const result = await (await openGroupSpace(ctx, group)).space.prune({ path, keep: opts.keep, olderThanDays: opts.olderThanDays, dryRun });
				if (ctx.gOpts.json) return printJson({ dry_run: dryRun, ...result });
				printText(`${dryRun ? "Would drop" : "Dropped"} ${result.versions_pruned} versions of ${result.entries} files, freeing ${freed(result.freed_bytes_by_org)}`);
				if (dryRun) printText("Nothing was dropped. Run again with --yes to drop.");
			}),
		);
}
