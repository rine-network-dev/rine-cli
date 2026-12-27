import type { HttpClient, MessageBlobRef, MessageRead } from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	decryptedFields,
	printAttachments,
	shownName,
} from "../src/commands/messages-read-attachments.js";
import { shownPayload } from "../src/commands/messages-read-payload.js";
import { BLOB_ID, KEY, KEY_COMMIT, blobEntry, plaintextWith } from "./attachments-support.js";

const SENDER = "11111111-1111-4111-8111-111111111111";
const STRANGER = "22222222-2222-4222-8222-222222222222";
const EARLIER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FUTURE = new Date(Date.now() + 5 * 86_400_000).toISOString();

let printed: string[];

beforeEach(() => {
	printed = [];
	vi.spyOn(console, "log").mockImplementation((line: unknown) => {
		printed.push(String(line));
	});
});
afterEach(() => vi.restoreAllMocks());

const message = (blobs?: MessageBlobRef[]) => ({ id: "m1", blobs }) as unknown as MessageRead;
const client = (referenced: { from_agent_id?: string; created_at: string } | Error): HttpClient =>
	({
		get: vi.fn(async () => {
			if (referenced instanceof Error) throw referenced;
			return referenced;
		}),
	}) as unknown as HttpClient;
const liveBlob = (over: Partial<MessageBlobRef> = {}): MessageBlobRef => ({
	blob_id: BLOB_ID,
	cipher_size: 0,
	state: "committed",
	reason: null,
	expires_at: FUTURE,
	...over,
});

describe("rine read: the attachments line", () => {
	it("names each file with its size and where it stands", async () => {
		const plaintext = await plaintextWith([{ name: "main.py", text: "print(1)\n" }], { text: "hi", blobs: [blobEntry()] });
		await printAttachments(client(new Error("unused")), { data: message([liveBlob()]), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[0]).toMatch(/^attachments: 2 · main\.py \(9 B, inline\) · plan\.pdf \(1\.2 MB, expires /);
	});

	it("never prints a name that carries terminal control sequences", async () => {
		const plaintext = JSON.stringify({ attachments: [{ kind: "inline", name: "a\u001b[31mred.txt", text: "x" }] });
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, true);
		expect(printed.join("\n")).not.toContain("\u001b");
		expect(printed.join("\n")).not.toContain("red.txt");
	});

	it("scrubs a name for display", () => {
		expect(shownName("a\u001b[31mred\u001b[0m.txt\u0007")).toBe("ared.txt");
		expect(shownName("\u001b[2J")).toBe("(unnamed)");
	});

	it("says gone when the blob is gone, with the reason", async () => {
		const plaintext = await plaintextWith([], { blobs: [blobEntry()] });
		const gone = liveBlob({ state: "gone", reason: "expired", expires_at: null });
		await printAttachments(client(new Error("unused")), { data: message([gone]), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[0]).toContain("gone (expired)");
	});

	it("says not available for a blob the message does not list", async () => {
		const plaintext = await plaintextWith([], { blobs: [blobEntry()] });
		await printAttachments(client(new Error("unused")), { data: message([]), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[0]).toContain("not available");
	});

	it("prints nothing for a payload without attachments", async () => {
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext: '{"text":"hi"}', verified: true }, true);
		expect(printed).toEqual([]);
	});

	it("reports a malformed manifest instead of showing any of it", async () => {
		const plaintext = JSON.stringify({ attachments: [{ kind: "inline", name: "x" }] });
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[0]).toMatch(/^attachments: not shown, the manifest is invalid \(/);
	});

	it("prints inline text only with --show-inline", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "hello inline" }]);
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed.join("\n")).not.toContain("hello inline");
		printed.length = 0;
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, true);
		expect(printed.join("\n")).toContain("--- a.txt ---\n  hello inline");
	});

	it("prints all of a long inline file with --show-inline", async () => {
		const text = `${"x".repeat(20_000)}END`;
		const plaintext = await plaintextWith([{ name: "a.txt", text }]);
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, true);
		expect(printed.join("\n")).toContain(text);
	});

	it("keeps the tabs and blank lines of an inline file", async () => {
		const plaintext = await plaintextWith([{ name: "Makefile", text: "all:\n\tmake\n\n\n\nend" }]);
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, true);
		expect(printed.at(-1)).toBe("--- Makefile ---\n  all:\n  \tmake\n  \n  \n  \n  end");
	});

	it("scrubs inline text shown with --show-inline", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "ok\u001b]0;pwned\u0007done" }]);
		await printAttachments(client(new Error("unused")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, true);
		expect(printed.join("\n")).not.toContain("\u001b");
		expect(printed.join("\n")).not.toContain("pwned");
	});
});

describe("rine read: a file that replaces another", () => {
	const replaces = { message_id: EARLIER, index: 1 };

	it("describes a replacement of the same sender's earlier message", async () => {
		const plaintext = await plaintextWith([{ name: "v2.txt", text: "two", replaces }]);
		await printAttachments(client({ from_agent_id: SENDER, created_at: "2026-01-07T10:00:00Z" }), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[1]).toMatch(/#0 v2\.txt replaces #1 of the sender's message from /);
	});

	it("warns that a different sender only claims to replace", async () => {
		const plaintext = await plaintextWith([{ name: "v2.txt", text: "two", replaces }]);
		await printAttachments(client({ from_agent_id: STRANGER, created_at: "2026-01-07T10:00:00Z" }), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[1]).toContain("claims to replace");
		expect(printed[1]).not.toContain("replaces #1");
	});

	it("says the earlier file is unreadable when the message cannot be fetched", async () => {
		const plaintext = await plaintextWith([{ name: "v2.txt", text: "two", replaces }]);
		await printAttachments(client(new Error("404")), { data: message(), senderAgentId: SENDER, plaintext, verified: true }, false);
		expect(printed[1]).toContain("replaces an earlier file");
	});

	it("looks nothing up for a message whose signature did not verify", async () => {
		const plaintext = await plaintextWith([{ name: "v2.txt", text: "two", replaces }]);
		const http = client({ from_agent_id: SENDER, created_at: "2026-01-07T10:00:00Z" });
		await printAttachments(http, { data: message(), senderAgentId: SENDER, plaintext, verified: false }, false);
		expect(http.get).not.toHaveBeenCalled();
		expect(printed[1]).toContain("replaces an earlier file");
	});
});

describe("rine read: what the payload cell and --json show", () => {
	it("shows the text without the fallback line and without the manifest", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "x" }], { text: "see attached", blobs: [blobEntry()] });
		expect(shownPayload("rine.v1.dm", plaintext)).toEqual({ cell: "see attached", below: [] });
	});

	it("drops every blob key from the JSON payload and lists the files without one", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "x" }], { blobs: [blobEntry()] });
		const fields = decryptedFields(plaintext, [liveBlob()]);
		const text = JSON.stringify(fields);
		expect(text).not.toContain(KEY);
		expect(text).not.toContain(KEY_COMMIT);
		expect(fields.attachments).toMatchObject([{ index: 0, kind: "inline" }, { index: 1, kind: "blob", blob_id: BLOB_ID, available: true, state: "committed" }]);
		expect(JSON.stringify(fields.decrypted_payload)).toContain("plan.pdf");
	});

	it("carries the refusal when the manifest is malformed", () => {
		const fields = decryptedFields(JSON.stringify({ attachments: [{ kind: "nope" }] }), undefined);
		expect(fields.attachments_malformed).toMatchObject({ index: 0 });
		expect(fields.attachments).toBeUndefined();
	});

	it("withholds a payload nobody could read", () => {
		expect(decryptedFields(undefined, undefined)).toEqual({ decrypted_payload: null });
	});
});
