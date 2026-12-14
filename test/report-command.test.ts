// `rine report`: the report file a recipient writes about a file a message carried.
//
// The message is opened by the real flow up to the decrypt, which is replaced by the result a decrypt
// returns: the plaintext and the signed envelope it came from. What is asserted is the file written,
// what is printed, and that nothing is overwritten.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as decryptModule from "../src/commands/messages-read-decrypt.js";
import { registerReport } from "../src/commands/report.js";
import * as outputModule from "../src/output.js";
import { BLOB_ID, blobEntry, plaintextWith } from "./attachments-support.js";

const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const SENDER_ID = "22222222-2222-4222-8222-222222222222";
const MESSAGE_ID = "abcdef12-3456-4789-8abc-def012345678";
const CONVERSATION_ID = "44444444-4444-4444-8444-444444444444";
const GROUP_ID = "55555555-5555-4555-8555-555555555555";
const KID = `rine:${SENDER_ID}#1`;
const SIGNATURE = new Uint8Array(64).fill(5);

let dir: string;
let lines: string[];
let errors: string[];
let json: unknown[];
let served: Record<string, unknown>;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "rine-report-cmd-"));
	lines = [];
	errors = [];
	json = [];
	served = {};
	vi.spyOn(console, "log").mockImplementation((line: unknown) => {
		lines.push(String(line));
	});
	vi.spyOn(outputModule, "printError").mockImplementation((s) => {
		errors.push(s);
	});
	vi.spyOn(outputModule, "printJson").mockImplementation((data) => {
		json.push(data);
	});
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(path.join(dir, "config")));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue(path.join(dir, "owner"));
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core, "actingRoster").mockResolvedValue([{ id: AGENT_ID, handle: "bot@acme.rine.network" }] as never);
	vi.spyOn(core, "resolveAgent").mockResolvedValue({ agentId: AGENT_ID });
	vi.spyOn(core, "agentKeysExist").mockReturnValue(true);
	vi.spyOn(core.HttpClient.prototype, "get").mockImplementation(async (route: string) => {
		if (route in served) return served[route];
		throw new core.RineApiError(404, "not found");
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	process.exitCode = undefined;
	fs.rmSync(dir, { recursive: true, force: true });
});

/** Serves message `MESSAGE_ID`, which opens to `plaintext` signed as the envelope says. */
function serve(plaintext: string, over: Record<string, unknown> = {}, signed = true): Uint8Array {
	const payload = new TextEncoder().encode(plaintext);
	served[`/messages/${MESSAGE_ID}`] = {
		id: MESSAGE_ID,
		conversation_id: CONVERSATION_ID,
		type: "rine.v1.dm",
		from_agent_id: SENDER_ID,
		to_agent_id: AGENT_ID,
		group_id: null,
		encryption_version: "hpke-hybrid-v2",
		encrypted_payload: "ENC",
		created_at: "2026-01-07T10:00:00Z",
		blobs: [],
		...over,
	};
	vi.spyOn(decryptModule, "openMessage").mockResolvedValue({
		result: { plaintext, ...(signed ? { envelope: { kid: KID, signature: SIGNATURE, payload } } : {}) },
		refusal: null,
	} as never);
	return payload;
}

function run(globalOpts: Record<string, unknown>, ...argv: string[]): Promise<unknown> {
	const program = new Command();
	program.option("--json", "Output JSON");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	registerReport(program);
	return program.parseAsync(["node", "rine", ...argv]);
}

const out = (): string => path.join(dir, "report.json");
const written = (): Record<string, unknown> => JSON.parse(fs.readFileSync(out(), "utf-8"));

describe("rine report", () => {
	it("writes the signed envelope and the blob ids to a file only its owner reads, and says what sending it discloses", async () => {
		const payload = serve(await plaintextWith([{ name: "a.txt", text: "a" }], { blobs: [blobEntry()] }));

		await run({}, "report", MESSAGE_ID, "--out", out(), "--note", "this is abusive");

		expect(written()).toEqual({
			v: 1,
			message_id: MESSAGE_ID,
			conversation_id: CONVERSATION_ID,
			group_id: null,
			encryption_version: "hpke-hybrid-v2",
			sender_agent_id: SENDER_ID,
			recipient_agent_id: AGENT_ID,
			kid: KID,
			signature: core.toBase64Url(SIGNATURE),
			payload: core.toBase64Url(payload),
			blob_ids: [BLOB_ID],
			attachment_index: null,
			reporter_note: "this is abusive",
		});
		expect(fs.statSync(out()).mode & 0o777).toBe(0o600);
		expect(lines.join("\n")).toMatch(/discloses|lets the operator open/);
		expect(lines.at(-1)).toBe(`Send ${out()} to community@rine.network.`);
		expect(process.exitCode).toBeUndefined();
	});

	it("reports one file with --index, and names the reader as the recipient of a group post", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }], { blobs: [blobEntry()] }), {
			group_id: GROUP_ID,
			to_agent_id: null,
			encryption_version: "sender-key-v1",
		});

		await run({}, "report", MESSAGE_ID, "--out", out(), "--index", "1");

		expect(written()).toMatchObject({ attachment_index: 1, group_id: GROUP_ID, recipient_agent_id: AGENT_ID });
		expect((written().blob_ids as string[]).length).toBe(1);
	});

	it("refuses an index the message does not have, and writes nothing", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));

		await run({}, "report", MESSAGE_ID, "--out", out(), "--index", "5");

		expect(errors[0]).toMatch(/no attachment 5/);
		expect(process.exitCode).toBe(1);
		expect(fs.existsSync(out())).toBe(false);
	});

	it("never overwrites a file that exists, a link included", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));
		const target = path.join(dir, "precious");
		fs.writeFileSync(target, "keep");
		fs.symlinkSync(target, out());

		await run({}, "report", MESSAGE_ID, "--out", out());

		expect(errors).toHaveLength(1);
		expect(process.exitCode).toBe(1);
		expect(fs.readFileSync(target, "utf-8")).toBe("keep");
	});

	it("refuses a message that opened without a signed envelope", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]), {}, false);

		await run({}, "report", MESSAGE_ID, "--out", out());

		expect(errors[0]).toMatch(/signed envelope/);
		expect(process.exitCode).toBe(1);
		expect(fs.existsSync(out())).toBe(false);
	});

	it("prints the file and the instructions as JSON under --json", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));

		await run({ json: true }, "report", MESSAGE_ID, "--out", out());

		expect(json[0]).toMatchObject({ report_file: out(), message_id: MESSAGE_ID });
		expect(lines).toEqual([]);
	});
});
