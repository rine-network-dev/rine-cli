/**
 * `rine report` — write the verifiable report of a file a message carried.
 *
 * The report holds the sender's signed payload exactly as it opened, which includes the key of every
 * file in it, so the operator can check the signature and open the file without anything of the
 * reporter's. Sending it discloses the reported file, and the rest of the message, to the operator.
 */

import * as fs from "node:fs";
import { buildReport, formatError } from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printJson, printText } from "../output.js";
import { fail, nonNegativeInteger, receive } from "./attachments-receive.js";

const OPERATOR_ADDRESS = "community@rine.network";

const DISCLOSURE =
	"This report contains the message's signed content, including the key of each file in it. " +
	"Sending it lets the operator open the reported file and read the rest of the message.";

/** Register `report` on the program. */
export function registerReport(program: Command): void {
	program
		.command("report")
		.description("Write the verifiable report of a file a message carried, for the operator")
		.argument("<message-id>", "Message ID")
		.requiredOption("--out <file>", "Where to write the report (a new file)")
		.option("--index <n>", "Report only this file (counting from 0)", nonNegativeInteger)
		.option("--note <text>", "What you want the operator to know")
		.addOption(actorOption("which agent is acting, and whose key opens the message"))
		.action(
			withClient(program, async (ctx, messageId: string, opts: { out: string; index?: number; note?: string }) => {
				const received = await receive(ctx, messageId);
				if (typeof received === "string") return fail(received);
				const { data, manifest, envelope, agentId } = received;
				if (envelope === undefined || data.from_agent_id === undefined) {
					return fail("This message did not open with a signed envelope, so it cannot be reported.");
				}
				try {
					const report = buildReport({ ...data, from_agent_id: data.from_agent_id }, envelope, manifest, {
						readerAgentId: agentId,
						index: opts.index,
						note: opts.note,
					});
					// `wx`: an existing file, or a link standing in for one, is never overwritten.
					fs.writeFileSync(opts.out, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx", mode: 0o600 });
				} catch (err) {
					return fail(formatError(err));
				}
				const instructions = `Send ${opts.out} to ${OPERATOR_ADDRESS}.`;
				if (ctx.gOpts.json) return printJson({ report_file: opts.out, message_id: data.id, instructions, notice: DISCLOSURE });
				printText(`Wrote ${opts.out}`);
				printText(`Note: ${DISCLOSURE}`);
				printText(instructions);
			}),
		);
}
