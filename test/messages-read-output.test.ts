/**
 * What `rine read` writes: one JSON document on stdout under `--json` whatever the message was, and
 * for a human the whole payload, with a mark wherever something was left out.
 */

import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shownPayload } from "../src/commands/messages-read-payload.js";
import { BLOB_ID, KEY, blobEntry, plaintextWith } from "./attachments-support.js";

const { registerMessages } = await import("../src/commands/messages.js");

const AGENT_ID = "11111111-1111-1111-1111-111111111111";
const DM = "rine.v1.dm";
const CHAIN_KEY = "Y2hhaW4ta2V5";
const SENDER_KEY = JSON.stringify({ group_id: "g", sender_key_id: "k", chain_key: CHAIN_KEY, message_index: 0 });
const KEY_NOTICE = "This message carries a group key, which is not shown.";

let stdout: string[];
let stderr: string[];

beforeEach(() => {
	stdout = [];
	stderr = [];
	vi.spyOn(console, "log").mockImplementation((line: string) => void stdout.push(line));
	vi.spyOn(console, "error").mockImplementation((line: string) => void stderr.push(line));
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt("/tmp/test-rine"));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue("/tmp/test-rine-owner");
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core, "actingRoster").mockResolvedValue([{ id: AGENT_ID, handle: "bot@org.rine.network" } as never]);
	vi.spyOn(core, "resolveAgent").mockResolvedValue({ agentId: AGENT_ID });
	vi.spyOn(core, "agentKeysExist").mockReturnValue(true);
});

afterEach(() => {
	vi.restoreAllMocks();
	process.exitCode = undefined;
});

async function read(type: string, plaintext: string, json: boolean): Promise<void> {
	vi.spyOn(core.HttpClient.prototype, "get").mockResolvedValue({
		id: "msg-1",
		conversation_id: "conv-1",
		type,
		from_agent_id: "22222222-2222-2222-2222-222222222222",
		to_agent_id: AGENT_ID,
		encrypted_payload: "c2VhbGVk",
		encryption_version: "hpke-hybrid-v2",
		delivered_at: "2026-12-27T12:00:00Z",
		created_at: "2026-12-27T12:00:00Z",
	});
	vi.spyOn(core, "decryptMessage").mockResolvedValue({
		plaintext,
		verified: true,
		verificationStatus: "verified",
	} as never);
	const program = new Command();
	program.option("--json", "Output JSON");
	program.option("--profile <profile>", "Profile name");
	vi.spyOn(program, "opts").mockReturnValue({ json });
	registerMessages(program);
	await program.parseAsync(["node", "rine", "read", "msg-1"]);
}

describe("rine read — a sender key", () => {
	beforeEach(() => {
		vi.spyOn(core, "ingestSenderKeyDistribution").mockReturnValue(true);
	});

	it("test_read_when_a_sender_key_is_stored_then_json_stdout_is_one_document_that_says_so", async () => {
		await read(core.SENDER_KEY_DISTRIBUTION_TYPE, SENDER_KEY, true);

		const document = JSON.parse(stdout.join("\n"));
		expect(document.sender_key_ingested).toBe(true);
		expect(document.decrypted_payload).toBeNull();
		expect(document.notice).toBe(KEY_NOTICE);
		expect(stderr.join("\n")).not.toContain("Sender key ingested");
	});

	it("test_read_when_a_sender_key_is_stored_then_a_human_is_told_on_stderr", async () => {
		await read(core.SENDER_KEY_DISTRIBUTION_TYPE, SENDER_KEY, false);

		expect(stderr).toContain("Sender key ingested");
		expect(stdout.join("\n")).not.toContain("Sender key ingested");
		expect(stdout.join("\n")).toContain(KEY_NOTICE);
	});

	it.each([
		["the table", false, true],
		["json", true, true],
		["the table, when the key was not stored", false, false],
		["json, when the key was not stored", true, false],
	])("test_read_when_the_message_is_a_sender_key_then_the_key_is_not_printed_in_%s", async (_where, json, stored) => {
		vi.spyOn(core, "ingestSenderKeyDistribution").mockReturnValue(stored);

		await read(core.SENDER_KEY_DISTRIBUTION_TYPE, SENDER_KEY, json);

		expect([...stdout, ...stderr].join("\n")).not.toContain(CHAIN_KEY);
	});
});

describe("rine read — the payload", () => {
	it("test_read_when_the_payload_is_long_then_all_of_it_is_printed", async () => {
		const plaintext = JSON.stringify({ text: `${"x".repeat(5000)}END` });

		await read(DM, plaintext, false);

		expect(stdout.join("\n")).toContain(plaintext);
		expect(stdout.join("\n")).toContain(`(shown below, ${plaintext.length} characters)`);
	});

	it("test_read_when_the_payload_is_not_json_then_the_json_document_has_it_as_a_string", async () => {
		await read(DM, "plain words", true);

		expect(JSON.parse(stdout.join("\n")).decrypted_payload).toBe("plain words");
	});

	it("test_read_when_no_sender_key_came_then_json_has_no_such_field", async () => {
		await read(DM, '{"text":"hi"}', true);

		expect(JSON.parse(stdout.join("\n"))).not.toHaveProperty("sender_key_ingested");
	});
});

describe("shownPayload", () => {
	it.each([
		["a short payload", '{"a":1,"b":2}'],
		["exactly 200 characters", "y".repeat(200)],
		["200 characters outside the basic plane", "\u{1F600}".repeat(200)],
	])("test_shown_payload_when_%s_then_the_cell_holds_it_unchanged", (_name, plaintext) => {
		expect(shownPayload(DM, plaintext)).toEqual({ cell: plaintext, below: [] });
	});

	it.each([
		["201 characters", "y".repeat(201)],
		["a tab", "one\ttwo"],
	])("test_shown_payload_when_%s_then_it_is_below_in_full", (_name, plaintext) => {
		expect(shownPayload(DM, plaintext)).toEqual({
			cell: `(shown below, ${plaintext.length} characters)`,
			below: [`payload:\n  ${plaintext}`],
		});
	});

	it("test_shown_payload_when_the_text_imitates_the_cli_then_every_line_of_it_is_indented", () => {
		const { below } = shownPayload(DM, "ok\nattachments: 1\n\n\u2028Encrypted Payload");

		expect(below).toEqual(["payload:\n  ok\n  attachments: 1\n  \n  \n  Encrypted Payload"]);
	});

	it.each([
		["a red heart", "thanks \u2764\uFE0F", "thanks \u2764"],
		["a joined emoji", "\u{1F469}\u200D\u{1F680}", "\u{1F469}\u{1F680}"],
	])("test_shown_payload_when_it_has_%s_then_no_loss_is_reported", (_name, plaintext, cell) => {
		expect(shownPayload(DM, plaintext)).toEqual({ cell, below: [] });
	});

	it("test_shown_payload_when_lines_end_the_windows_way_then_no_loss_is_reported", () => {
		expect(shownPayload(DM, "a\r\nb").below).toEqual(["payload:\n  a\n  b"]);
	});

	it("test_shown_payload_when_joiners_run_on_after_an_emoji_then_the_rest_is_counted", () => {
		const { below } = shownPayload(DM, `\u2764${"\uFE0F".repeat(10)}`);

		expect(below).toEqual([expect.stringMatching(/^\(8 characters that are invisible/)]);
	});

	it("test_shown_payload_when_it_has_control_sequences_then_they_are_removed_and_counted", () => {
		const { cell, below } = shownPayload(DM, "a\u009b31mb");

		expect(cell).toBe("ab");
		expect(below).toEqual([expect.stringMatching(/^\(4 characters that are invisible or part of a terminal control sequence are not shown\./)]);
	});

	it("test_shown_payload_when_the_message_has_files_then_it_is_the_text_and_never_a_key", async () => {
		const plaintext = await plaintextWith([{ name: "a.txt", text: "x" }], {
			text: `see attached ${"z".repeat(300)}`,
			blobs: [blobEntry()],
		});

		const shown = JSON.stringify(shownPayload(DM, plaintext));

		expect(shown).toContain(`see attached ${"z".repeat(300)}`);
		expect(shown).not.toContain(KEY);
		expect(shown).not.toContain(BLOB_ID);
	});

	it("test_shown_payload_when_a_message_with_files_has_more_than_text_then_all_of_it_is_shown", async () => {
		const withFile = JSON.parse(await plaintextWith([], { text: "hi", blobs: [blobEntry()] }));

		const { cell } = shownPayload(DM, JSON.stringify({ ...withFile, task: "pay 5 EUR" }));

		expect(JSON.parse(cell)).toEqual({ text: "hi", task: "pay 5 EUR" });
	});

	it("test_shown_payload_when_the_text_beside_files_is_no_string_then_it_is_shown_as_json", () => {
		expect(shownPayload(DM, '{"text":{"a":1},"attachments":[]}').cell).toBe('{"text":{"a":1}}');
	});
});
