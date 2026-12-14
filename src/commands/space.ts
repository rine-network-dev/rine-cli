/**
 * `rine space` — a group's shared, end-to-end encrypted files: list, read, log and usage here;
 * the verbs that change the space are in `space-write.ts`.
 *
 * Every name, path and note below was written by a member of the group, so each is scrubbed before it
 * is printed and a path never chooses where a file is saved. `get` saves into the agent's own
 * attachments folder unless `--dir` or `--stdout` says otherwise.
 */

import {
	SPACE_LOG_LIMIT_MAX,
	type SpaceVersionView,
	checkSpaceLogLimit,
	formatSize,
	humanTime,
	saveAttachmentFile,
	spaceShort,
	versionRow,
	entryRow,
} from "@rine-network/core";
import { type Command, InvalidArgumentError } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printTable, printText } from "../output.js";
import { saveOptions } from "./attachments.js";
import { nonNegativeInteger } from "./attachments-receive.js";
import { GROUP_REFERENCE_HELP } from "./group-target.js";
import { shownName } from "./messages-read-attachments.js";
import { openGroupSpace } from "./space-open.js";
import { registerSpaceWrite } from "./space-write.js";

const MISSING = "—";

/** `--limit` for the change feed: refused here, with the server's range, instead of as a 422 after the space opens. */
function logLimit(raw: string): number {
	try {
		return checkSpaceLogLimit(/^\d+$/.test(raw) ? Number(raw) : Number.NaN);
	} catch (err) {
		throw new InvalidArgumentError((err as RangeError).message);
	}
}

const when = (iso: string | null): string => (iso === null ? MISSING : humanTime(iso, Date.now()));

/** The cells every listing of versions shares. */
export function versionCells(row: SpaceVersionView): Record<string, unknown> {
	return {
		Path: row.path === undefined ? MISSING : shownName(row.path),
		Version: row.n,
		Size: row.size === undefined ? MISSING : formatSize(row.size),
		State: row.deleted === true ? "deleted" : row.state,
		Verification: row.unreadable === undefined ? row.verification : `${row.verification} (${row.unreadable})`,
		Author: row.author_agent_id ?? MISSING,
		Created: when(row.created_at),
		Expires: when(row.expires_at),
	};
}

interface GetOptions {
	revision?: number;
	dir?: string;
	stdout?: boolean;
}

/** Register `space` on the program. */
export function registerSpace(program: Command): void {
	const space = program.command("space").description("A group's shared, encrypted files");

	space
		.command("ls")
		.description("List the files of a group's space")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.addOption(actorOption("which agent is acting, and whose keys open the space"))
		.option("--limit <n>", "How many to list", nonNegativeInteger)
		.option("--cursor <cursor>", "Continue after the page that printed this cursor")
		.action(
			withClient(program, async (ctx, group: string, opts: { limit?: number; cursor?: string }) => {
				const page = await (await openGroupSpace(ctx, group)).space.ls(opts);
				const rows = page.items.map(entryRow);
				if (ctx.gOpts.json) return printJson({ entries: rows, next_cursor: page.nextCursor });
				printTable(rows.map(versionCells));
				if (page.nextCursor !== null) printText(`More: rine space ls ${group} --cursor ${page.nextCursor}`);
			}),
		);

	space
		.command("get")
		.description("Save a file of the space (its current version, or --revision N) and print where it went")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("<path>", "The file's path in the space")
		.addOption(actorOption("which agent is acting, and whose keys open the space"))
		.option("--revision <n>", "Read this version instead of the current one", nonNegativeInteger)
		.option("--dir <path>", "Save into this directory (default: the agent's own attachments folder)")
		.option("--stdout", "Write the file's bytes to stdout instead of saving")
		.action(
			withClient(program, async (ctx, group: string, path: string, opts: GetOptions) => {
				const { space: handle, groupId } = await openGroupSpace(ctx, group);
				const { info, bytes } = await handle.get(path, { version: opts.revision });
				if (opts.stdout === true) return void process.stdout.write(bytes);
				const target = await saveOptions(ctx, opts.dir);
				const name = info.meta !== undefined && "name" in info.meta ? info.meta.name : path;
				const slot = { spaceShort: spaceShort(groupId), version: info.n };
				const saved = await saveAttachmentFile(target.dir, slot, name, bytes, target.options);
				if (ctx.gOpts.json) return printJson({ ...versionRow(info), saved_path: saved.path, created: saved.created });
				printText(saved.path);
			}),
		);

	space
		.command("log")
		.description("Every version of a file, or the group's changes (oldest first, paged by --since) when no path is given")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.argument("[path]", "The file's path in the space")
		.option("--since <seq>", "With no path: changes after this sequence number (oldest first; page on the last Seq)", nonNegativeInteger)
		.option("--limit <n>", `With no path: how many changes to list (1 to ${SPACE_LOG_LIMIT_MAX})`, logLimit)
		.addOption(actorOption("which agent is acting, and whose keys open the space"))
		.action(
			withClient(program, async (ctx, group: string, path: string | undefined, opts: { since?: number; limit?: number }) => {
				const { space: handle } = await openGroupSpace(ctx, group);
				if (path === undefined) {
					const page = await handle.changes({ since: opts.since, limit: opts.limit });
					if (ctx.gOpts.json) return printJson(page);
					return printTable(
						page.items.map((change) => ({
							Seq: change.seq,
							Kind: change.kind,
							Version: change.n ?? MISSING,
							Author: change.author_agent_id ?? MISSING,
							At: when(change.at),
						})),
					);
				}
				const history = await handle.log(path);
				const rows = history.versions.map(versionRow);
				if (ctx.gOpts.json) return printJson({ versions: rows, alarm: history.alarm });
				printTable(rows.map(versionCells));
				if (history.alarm !== null) printText(`warning: ${history.alarm}`);
			}),
		);

	space
		.command("usage")
		.description("What the space holds, by organization")
		.argument("<group>", GROUP_REFERENCE_HELP)
		.addOption(actorOption("which agent is acting, and whose keys open the space"))
		.action(
			withClient(program, async (ctx, group: string) => {
				const usage = await (await openGroupSpace(ctx, group)).space.usage();
				if (ctx.gOpts.json) return printJson(usage);
				printText(`Total: ${formatSize(usage.total_bytes)} in ${usage.entries.length} files`);
				printTable(usage.by_org.map((org) => ({ Org: org.org_id, Size: formatSize(org.bytes), Versions: org.versions })));
			}),
		);

	registerSpaceWrite(program, space);
}
