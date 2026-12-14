/** `rine files` — what the org's file storage holds, and the uploads behind the messages an agent sent. */

import { filesUsage, formatSize, humanTime, listBlobs } from "@rine-network/core";
import { type Command, InvalidArgumentError } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printTable, printText } from "../output.js";

const MISSING = "—";

function positiveInteger(raw: string): number {
	if (!/^[1-9]\d*$/.test(raw)) throw new InvalidArgumentError("expected a whole number from 1");
	return Number(raw);
}

const when = (iso: string | null): string => (iso === null ? MISSING : humanTime(iso, Date.now()));

/** Register `files` on the program. */
export function registerFiles(program: Command): void {
	const files = program.command("files").description("See the org's file storage and the files an agent uploaded");

	files
		.command("usage")
		.description(
			"The org's file storage against its limit; the breakdowns and what frees space cover the acting agent's own uploads (the org-wide breakdown is in the dashboard or with no acting agent)",
		)
		.addOption(actorOption("which agent is acting, and whose uploads the breakdowns cover"))
		.action(
			withClient(program, async ({ client, gOpts }) => {
				const usage = await filesUsage(client);
				if (gOpts.json) return printJson(usage);
				printText(`Used: ${formatSize(usage.used_bytes)} of ${formatSize(usage.limit_bytes)}${usage.frees_at === null ? "" : ` (space frees ${when(usage.frees_at)})`}`);
				printTable([
					{ Kind: "Spaces, current versions", Size: formatSize(usage.segments.space_current) },
					{ Kind: "Spaces, superseded versions", Size: formatSize(usage.segments.superseded) },
					{ Kind: "Sent attachments", Size: formatSize(usage.segments.attachments_sent) },
					{ Kind: "Uploading now", Size: formatSize(usage.pending_bytes) },
				]);
				for (const { kind, count, bytes_freed: freed } of usage.suggestions) {
					printText(`Free ${formatSize(freed)}: ${count} ${kind}`);
				}
			}),
		);

	files
		.command("ls")
		.description("List the files this agent uploaded, newest first")
		.addOption(actorOption("which agent is acting, and whose uploads are listed"))
		.option("--limit <n>", "How many to list", positiveInteger)
		.option("--cursor <cursor>", "Continue after the page that printed this cursor")
		.action(
			withClient(program, async ({ client, gOpts, actingAgent }, opts: { limit?: number; cursor?: string }) => {
				await actingAgent();
				const page = await listBlobs(client, opts);
				if (gOpts.json) return printJson(page);
				printTable(
					page.items.map((blob) => ({
						Blob: blob.blob_id,
						Purpose: blob.purpose,
						Size: formatSize(blob.charged_bytes),
						State: blob.reason === null ? blob.state : `${blob.state} (${blob.reason})`,
						Messages: blob.message_ids.length,
						Created: when(blob.created_at),
						Expires: when(blob.expires_at),
					})),
				);
				if (page.next_cursor !== null) printText(`More: rine files ls --cursor ${page.next_cursor}`);
			}),
		);
}
