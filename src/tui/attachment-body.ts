/**
 * The body of a message that carries files: its text, one line naming each file, and any other
 * field it has. The reader has already taken the manifest out of the text and listed the files
 * beside it, so no blob key reaches this view.
 */
import { type AttachmentListing, formatSize, stripFallback } from "@rine-network/core";
import { shownName } from "../commands/messages-read-attachments.js";

const SEPARATOR = " · ";

/** The body for a reader's `text` and its file listing, or null when the message has no files. */
export function attachmentBody(text: string, listing: AttachmentListing): string | null {
	if (listing.entries.length === 0 && listing.malformed === null) return null;
	let payload: unknown;
	try {
		payload = JSON.parse(text);
	} catch {
		return null;
	}
	if (typeof payload !== "object" || payload === null || Array.isArray(payload)) return null;
	const { text: shown, ...rest } = payload as Record<string, unknown>;
	const files =
		listing.malformed === null
			? `attachments: ${listing.entries.length}${SEPARATOR}${listing.entries
					.map((file) => `${shownName(file.name)} (${formatSize(file.size)}${file.blobId === null ? ", inline" : ""})`)
					.join(SEPARATOR)}`
			: `attachments: not shown, the manifest is invalid (${listing.malformed})`;
	const shownText = typeof shown === "string" ? stripFallback(shown, listing.entries) : "";
	return [shownText, files, Object.keys(rest).length > 0 ? JSON.stringify(rest) : ""].filter((part) => part !== "").join("\n");
}
