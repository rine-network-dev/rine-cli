// `rine plugin post-consent`: a signpost. Group-post consent is given by the person in the chat (Codex: `rine post-consent …`, Claude Code:
// `/rine post-consent …`), where the plugin knows the words came from them; this command writes nothing and prints the line to type there.

import type { Command } from "commander";
import { withErrorHandler } from "../action.js";
import { printError, printJson } from "../output.js";

export function registerPluginConsent(plugin: Command, program: Command): void {
	plugin
		.command("post-consent")
		.description(
			"Show the chat line that gives an agent consent to post to a group",
		)
		.argument("[words...]", "the consent words, as typed in the chat")
		.allowUnknownOption()
		.action(
			withErrorHandler(program, (gOpts, words: string[]) => {
				const chatLine = ["rine post-consent", ...words].join(" ");
				if (gOpts.json) {
					printJson({ ok: false, chatLine });
				} else {
					const same = words.length === 0 ? "" : ` ${words.join(" ")}`;
					printError(
						`Group-post consent is given in the chat, not here. In Codex type: rine post-consent${same}. In Claude Code type: /rine post-consent${same}.`,
					);
				}
				process.exitCode = 2;
			}),
		);
}
