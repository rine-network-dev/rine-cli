import {
	ACTING_AGENT_HEADER,
	catchUpFields,
	catchUpNote,
	decryptThreadRows,
	readThreadPage,
	resolveThreadRef,
	splitThreadCatchUp,
	THREAD_REF_SURFACES,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printError, printJson, printTable } from "../output.js";
import { GROUP_REFERENCE_HELP } from "./group-target.js";
import { HIDE_CONTROL_HELP, withoutControlFrames } from "./hide-control.js";
import { addInboxCommand } from "./messages-inbox.js";
import { addReadCommand } from "./messages-read.js";
import { addReplyCommand } from "./messages-reply.js";
import { threadRow } from "./messages-rows.js";
import { registerSend } from "./messages-send.js";

function addMessageCommands(parent: Command, program: Command): void {
	addReadCommand(parent, program);
	registerSend(parent, program);
	addInboxCommand(parent, program);
	addReplyCommand(parent, program);

	parent
		.command("thread")
		.description(
			"Show the both-sided, decrypted transcript of a conversation or a group (role-tagged)",
		)
		// The conversation id is optional and positional; a group is named with
		// `--group`, the way every other group verb takes it.
		.argument("[conversation-id]", "Conversation ID")
		.option("--group <ref>", GROUP_REFERENCE_HELP)
		.addOption(actorOption())
		.option("--limit <n>", "Max turns to return (most-recent window)")
		.option("--hide-control", HIDE_CONTROL_HELP)
		.action(
			withClient(
				program,
				async (
					{ client, gOpts, dirs: { configDir }, actingAgent },
					conversationId: string | undefined,
					opts: { group?: string; agent?: string; limit?: string; hideControl?: boolean },
				) => {
					// Both refusals — naming both references or neither, and a
					// conversation id the wire would not read as a UUID — are decided
					// in rine-core before a request is spent, and spell the parameters
					// the way this surface takes them. 🔴 Ordered BEFORE `actingAgent()`,
					// which fetches this org's agents: a refusal advertised as costing
					// nothing must actually cost nothing. `rine-mcp` orders it the same
					// way (`src/tools/messaging-thread.ts`) and says so there too.
					const ref = resolveThreadRef(
						{ group: opts.group, conversationId },
						THREAD_REF_SURFACES.cli,
					);
					const agentId = await actingAgent();
					const data = await readThreadPage(client, ref, {
						...(opts.limit ? { limit: opts.limit } : {}),
						extraHeaders: { [ACTING_AGENT_HEADER]: agentId },
					});

					// The plural call is the render boundary: it decrypts the rows
					// concurrently, and owns the one decision this map could not — a transcript of unopenable group messages says
					// why once, then marks, instead of repeating a paragraph per row.
					const decrypted = await decryptThreadRows(
						configDir,
						agentId,
						data.messages ?? [],
						client,
						null,
					);
					// Summarised from every row BEFORE control frames are dropped: the
					// row whose read ran the sync is often one of them.
					const { entries: bare, catchUp } = splitThreadCatchUp(decrypted);
					const entries = withoutControlFrames(bare, opts.hideControl);

					// The same sentence `rine read` prints, once per read, on stderr in
					// both modes (as `rine stream` does), so it survives a
					// `--hide-control` that leaves no turn and stdout keeps its shape.
					const note = catchUpNote(catchUp);
					if (note) printError(note);
					if (gOpts.json) {
						// Always an array: the catch-up pair rides on the first turn.
						printJson(
							catchUp && entries[0]
								? [{ ...entries[0], ...catchUpFields(catchUp) }, ...entries.slice(1)]
								: entries,
						);
					} else {
						printTable(entries.map(threadRow));
					}
				},
			),
		);
}

export function registerMessages(program: Command): void {
	addMessageCommands(program, program);

	const message = program
		.command("message")
		.description("Message operations (aliases: send/read/inbox/reply)");
	addMessageCommands(message, program);
}
