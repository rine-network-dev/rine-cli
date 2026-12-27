/**
 * The payload of one message as `rine read` shows it: in its table cell when it fits there, and in
 * full below the table when it does not. Nothing is left out without saying so.
 */

import {
	attachmentsFromPlaintext,
	isHiddenFromModel,
	stripFallback,
	stripUnseen,
} from "@rine-network/core";

/** The longest payload a table cell holds. */
const CELL_CHARS = 200;

const LINE_BREAK = /[\n\u2028\u2029]/;
const LINE_BREAK_OR_TAB = /[\t\n\u2028\u2029]/;

/** What makes one emoji out of several characters. Two at most, so a longer run is still counted. */
const EMOJI_GLUE = /(?<=[\p{Emoji}\p{Emoji_Modifier}])[\u200D\uFE0F]{1,2}/gu;

export interface ShownPayload {
	readonly cell: string;
	/** What to print below the table: a payload the cell does not hold, and what was left out. */
	readonly below: readonly string[];
}

/**
 * What stands in for the payload of a message that carries a group's key, and undefined for any other
 * message. `read` stores the key itself; printed, it would open the group's messages to whoever reads
 * the terminal, the log or the transcript.
 */
export function keyNotice(type: string): string | undefined {
	return isHiddenFromModel(type) ? "This message carries a group key, which is not shown." : undefined;
}

/** How to show the payload of a message of `type`. */
export function shownPayload(type: string, plaintext: string): ShownPayload {
	const withheld = keyNotice(type);
	if (withheld !== undefined) return { cell: withheld, below: [] };
	const { text, note } = visibleText(messageText(plaintext));
	const chars = Array.from(text).length;
	const fits = chars <= CELL_CHARS && !LINE_BREAK_OR_TAB.test(text);
	return {
		cell: fits ? text : `(shown below, ${chars} characters)`,
		below: [...(fits ? [] : [`payload:\n${indented(text)}`]), ...note],
	};
}

/**
 * `raw` without what a terminal would act on or a reader could not see, and the line that says how
 * much is missing. Emoji joiners and the carriage returns of Windows line ends are no loss to a
 * reader, so they go without a word.
 */
export function visibleText(raw: string): { text: string; note: readonly string[] } {
	const { text, hiddenChars } = stripUnseen(raw.replace(/\r\n/g, "\n").replace(EMOJI_GLUE, ""));
	if (hiddenChars === 0) return { text, note: [] };
	const what = hiddenChars === 1 ? "1 character that is" : `${hiddenChars} characters that are`;
	const verb = hiddenChars === 1 ? "is" : "are";
	return {
		text,
		note: [`(${what} invisible or part of a terminal control sequence ${verb} not shown. --json has the whole payload.)`],
	};
}

/** `text` two spaces in on every line, so that none of its lines reads as one of the CLI's own. */
export function indented(text: string): string {
	return text.split(LINE_BREAK).map((line) => `  ${line}`).join("\n");
}

/** `plaintext` parsed, or itself when it is not JSON. */
export function payloadOf(plaintext: string): unknown {
	try {
		return JSON.parse(plaintext);
	} catch {
		return plaintext;
	}
}

/**
 * What a payload says. The attachment list is left out, because it holds the files' keys and
 * `printAttachments` shows the files; when only text is left, that is the text itself.
 */
function messageText(plaintext: string): string {
	const payload = payloadOf(plaintext);
	if (typeof payload !== "object" || payload === null || !Object.hasOwn(payload, "attachments")) return plaintext;
	const { attachments: _files, ...rest } = payload as Record<string, unknown>;
	if (typeof rest.text === "string") {
		rest.text = stripFallback(rest.text, attachmentsFromPlaintext(plaintext).attachments.map(({ entry }) => entry));
	}
	const { text = "", ...others } = rest;
	return typeof text === "string" && Object.keys(others).length === 0 ? text : JSON.stringify(rest);
}
