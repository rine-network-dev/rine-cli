import { type AttachmentListing, attachmentsFromPlaintext, withoutManifest } from "@rine-network/core";
import { describe, expect, it } from "vitest";
import { formatPayload as formatPayloadOf } from "../src/tui/view-model.js";
import { KEY, KEY_COMMIT, blobEntry, plaintextWith } from "./attachments-support.js";

/** The body for a payload as the org reader hands it over: manifest out of the text, files beside it. */
function formatPayload(plaintext: string): string {
	const { attachments, malformed } = attachmentsFromPlaintext(plaintext);
	const listing: AttachmentListing = {
		entries: attachments.map(({ index, entry }) => ({
			index,
			name: entry.name,
			size: entry.size,
			mediaType: entry.media_type,
			blobId: entry.kind === "blob" ? entry.blob_id : null,
		})),
		malformed: malformed === null ? null : malformed.reason,
	};
	const parsed: unknown = JSON.parse(plaintext);
	const text = JSON.stringify(withoutManifest(parsed));
	return formatPayloadOf(text, listing);
}

describe("the reader's body for a message with files", () => {
	it("shows the text, one line naming the files and no blob key", async () => {
		const plaintext = await plaintextWith([{ name: "main.py", text: "print(1)\n" }], {
			text: "see attached",
			blobs: [blobEntry()],
		});
		const body = formatPayload(plaintext);
		expect(body).toBe("see attached\nattachments: 2 · main.py (9 B, inline) · plan.pdf (1.2 MB)");
		expect(body).not.toContain(KEY);
		expect(body).not.toContain(KEY_COMMIT);
	});

	it("keeps any other field of the payload visible", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "x" }], { extra: { ticket: 41 } });
		expect(formatPayload(plaintext)).toContain('{"ticket":41}');
	});

	it("never draws a file name that carries a control sequence", () => {
		const plaintext = JSON.stringify({ attachments: [{ kind: "inline", name: "a\u001b[2Jb.txt", text: "x" }] });
		expect(formatPayload(plaintext)).not.toContain("\u001b");
	});

	it("says the manifest is invalid and still shows no key when it is malformed", () => {
		const plaintext = JSON.stringify({ text: "hi", attachments: [{ kind: "blob", key: KEY }] });
		const body = formatPayload(plaintext);
		expect(body).toContain("not shown, the manifest is invalid");
		expect(body).not.toContain(KEY);
	});

	it("leaves a payload without attachments as it was", () => {
		expect(formatPayload('{"text":"hello"}')).toBe("hello");
		expect(formatPayload('{"a":1,"text":"x"}')).toBe('{"a":1,"text":"x"}');
	});
});
