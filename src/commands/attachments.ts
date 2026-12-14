/**
 * `rine attachments` — list the files a received message carries, and save them.
 *
 * Saving is always a command a person or script runs on purpose, never a side effect of reading.
 * A directory named with `--dir` is the user's choice; without it files go to the agent's own
 * folder, whose name comes from the agent's handle.
 */

import {
	type HttpClient,
	SaveDirChooser,
	type SaveOptions,
	defaultSaveDir,
	formatError,
	messageShort,
	readAttachment,
	saveAttachmentFile,
} from "@rine-network/core";
import type { Command } from "commander";
import { type ActionContext, withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printTable, printText } from "../output.js";
import { type Received, fail, nonNegativeInteger, receive } from "./attachments-receive.js";
import { attachmentDetail, attachmentJson, shownName } from "./messages-read-attachments.js";

export async function saveOptions(ctx: ActionContext, dir: string | undefined): Promise<{ dir: string; options: SaveOptions }> {
	if (dir !== undefined) {
		return { dir, options: { dirPolicy: { chosenBy: SaveDirChooser.User }, localCapBytes: null } };
	}
	const agentId = await ctx.actingAgent();
	const handle = (await ctx.agents()).find((agent) => agent.id === agentId)?.handle;
	const own = defaultSaveDir(handle ?? agentId);
	return { dir: own, options: { dirPolicy: { defaultDir: own } } };
}

async function save(
	client: HttpClient,
	{ data, manifest }: Received,
	where: { dir: string; options: SaveOptions },
	index: number | undefined,
): Promise<{ index: number; name: string; path: string; created: boolean }[]> {
	const chosen = manifest.attachments.filter((found) => index === undefined || found.index === index);
	if (chosen.length === 0) throw new RangeError(`The message has no attachment ${index}`);
	const saved = [];
	for (const { index: at, entry } of chosen) {
		try {
			const bytes = await readAttachment(client, { attachments: manifest.attachments }, at);
			const file = await saveAttachmentFile(where.dir, { messageShort: messageShort(data.id), index: at }, entry.name, bytes, where.options);
			saved.push({ index: at, name: entry.name, path: file.path, created: file.created });
		} catch (err) {
			fail(`#${at} ${shownName(entry.name)}: ${formatError(err)}`);
		}
	}
	return saved;
}

/** Register `attachments` on the program. */
export function registerAttachments(program: Command): void {
	const attachments = program.command("attachments").description("Save or list the files a message carries");

	attachments
		.command("save")
		.description("Save a message's files to disk and print where they went")
		.argument("<message-id>", "Message ID")
		.addOption(actorOption("which agent is acting, and whose key opens the message"))
		.option("--index <n>", "Save only this file (counting from 0)", nonNegativeInteger)
		.option("--dir <path>", "Save into this directory (default: the agent's own attachments folder)")
		.action(
			withClient(program, async (ctx, messageId: string, opts: { index?: number; dir?: string }) => {
				const received = await receive(ctx, messageId);
				if (typeof received === "string") return fail(received);
				const saved = await save(ctx.client, received, await saveOptions(ctx, opts.dir), opts.index);
				if (ctx.gOpts.json) return printJson({ saved });
				for (const file of saved) printText(file.path);
			}),
		);

	attachments
		.command("ls")
		.description("List a message's files")
		.argument("<message-id>", "Message ID")
		.addOption(actorOption("which agent is acting, and whose key opens the message"))
		.action(
			withClient(program, async (ctx, messageId: string) => {
				const received = await receive(ctx, messageId);
				if (typeof received === "string") return fail(received);
				const { data, manifest } = received;
				if (ctx.gOpts.json) return printJson({ attachments: manifest.attachments.map((found) => attachmentJson(found, data.blobs)) });
				printTable(
					manifest.attachments.map((found) => ({
						Index: found.index,
						Name: shownName(found.entry.name),
						Type: shownName(found.entry.media_type),
						Details: attachmentDetail(found, data.blobs),
					})),
				);
			}),
		);
}
