// `rine attachments save|ls` and `rine files usage|ls`.
//
// The message is opened by the real flow up to the decrypt, which is replaced by a plaintext built the
// way a sender builds one; the blob download is replaced by the bytes it would return. What is asserted
// is what lands on disk, what is printed, and that no key is.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerAttachments } from "../src/commands/attachments.js";
import { registerFiles } from "../src/commands/files.js";
import * as decryptModule from "../src/commands/messages-read-decrypt.js";
import * as outputModule from "../src/output.js";
import { BLOB_ID, KEY, blobEntry, plaintextWith } from "./attachments-support.js";

const API_URL = "https://test.rine.network";
const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const SENDER_ID = "22222222-2222-4222-8222-222222222222";
const MESSAGE_ID = "abcdef12-3456-4789-8abc-def012345678";

let dir: string;
let lines: string[];
let errors: string[];
let tables: Record<string, unknown>[][];
let json: unknown[];
let served: Record<string, unknown>;

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "rine-attachments-cmd-"));
	lines = [];
	errors = [];
	tables = [];
	json = [];
	served = {};
	vi.stubEnv("XDG_DATA_HOME", path.join(dir, "data"));
	vi.spyOn(console, "log").mockImplementation((line: unknown) => {
		lines.push(String(line));
	});
	vi.spyOn(outputModule, "printError").mockImplementation((s) => {
		errors.push(s);
	});
	vi.spyOn(outputModule, "printTable").mockImplementation((rows) => {
		tables.push(rows);
	});
	vi.spyOn(outputModule, "printJson").mockImplementation((data) => {
		json.push(data);
	});
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(path.join(dir, "config")));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue(API_URL);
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
	vi.unstubAllEnvs();
	process.exitCode = undefined;
	fs.rmSync(dir, { recursive: true, force: true });
});

/** Serves message `MESSAGE_ID`, which opens to `plaintext`. */
function serve(plaintext: string | undefined, over: Record<string, unknown> = {}): void {
	served[`/messages/${MESSAGE_ID}`] = {
		id: MESSAGE_ID,
		type: "rine.v1.dm",
		from_agent_id: SENDER_ID,
		encryption_version: "hpke-hybrid-v2",
		encrypted_payload: "ENC",
		created_at: "2026-01-07T10:00:00Z",
		blobs: [{ blob_id: BLOB_ID, cipher_size: 0, state: "committed", reason: null, expires_at: null }],
		...over,
	};
	vi.spyOn(decryptModule, "openMessage").mockResolvedValue({
		result: plaintext === undefined ? undefined : { plaintext },
		refusal: plaintext === undefined ? { message: "cannot open this one", code: null } : null,
	} as never);
}

function run(globalOpts: Record<string, unknown>, ...argv: string[]): Promise<unknown> {
	const program = new Command();
	program.option("--json", "Output JSON");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	registerAttachments(program);
	registerFiles(program);
	return program.parseAsync(["node", "rine", ...argv]);
}

const saveDir = (): string => path.join(dir, "saved");

describe("rine attachments save", () => {
	it("saves every file into --dir under a name that carries the message and the index, and prints the paths", async () => {
		serve(await plaintextWith([{ name: "main.py", text: "print(1)\n" }, { name: "notes.txt", text: "notes" }]));

		await run({}, "attachments", "save", MESSAGE_ID, "--dir", saveDir());

		expect(lines).toEqual([path.join(saveDir(), "abcdef12-0-main.py"), path.join(saveDir(), "abcdef12-1-notes.txt")]);
		expect(fs.readFileSync(lines[0] as string, "utf-8")).toBe("print(1)\n");
		expect(fs.statSync(lines[0] as string).mode & 0o777).toBe(0o600);
		expect(process.exitCode).toBeUndefined();
	});

	it("saves one file with --index and downloads a blob through the entry's key", async () => {
		serve(await plaintextWith([{ name: "main.py", text: "x" }], { blobs: [blobEntry({ name: "plan.pdf" })] }));
		const read = vi.spyOn(core, "readAttachment").mockResolvedValue(new TextEncoder().encode("PDF"));

		await run({}, "attachments", "save", MESSAGE_ID, "--index", "1", "--dir", saveDir());

		expect(lines).toEqual([path.join(saveDir(), "abcdef12-1-plan.pdf")]);
		expect(read.mock.calls[0]?.[2]).toBe(1);
		expect(fs.readFileSync(lines[0] as string, "utf-8")).toBe("PDF");
	});

	it("saves into the agent's own folder, named by its handle, when no --dir is given", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));

		await run({}, "attachments", "save", MESSAGE_ID);

		const saved = lines[0] as string;
		expect(saved.startsWith(path.join(dir, "data", "rine", "attachments") + path.sep)).toBe(true);
		expect(path.basename(saved)).toBe("abcdef12-0-a.txt");
	});

	it("saves what it can, names what it could not, and exits 1", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }], { blobs: [blobEntry()] }));
		vi.spyOn(core, "readAttachment").mockImplementation(async (_client, _message, index) => {
			if (index === 1) throw new core.BlobNotFoundError();
			return new TextEncoder().encode("a");
		});

		await run({}, "attachments", "save", MESSAGE_ID, "--dir", saveDir());

		expect(lines).toEqual([path.join(saveDir(), "abcdef12-0-a.txt")]);
		expect(errors[0]).toMatch(/^#1 plan\.pdf: /);
		expect(process.exitCode).toBe(1);
	});

	it("prints the saved files under --json", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));

		await run({ json: true }, "attachments", "save", MESSAGE_ID, "--dir", saveDir());

		expect(json).toEqual([{ saved: [{ index: 0, name: "a.txt", path: path.join(saveDir(), "abcdef12-0-a.txt"), created: true }] }]);
	});

	it("refuses a message that carries no files", async () => {
		serve('{"text":"hi"}');

		await run({}, "attachments", "save", MESSAGE_ID, "--dir", saveDir());

		expect(errors).toEqual(["This message has no attachments."]);
		expect(process.exitCode).toBe(1);
		expect(fs.existsSync(saveDir())).toBe(false);
	});

	it("says why a message that stays closed lists nothing", async () => {
		serve(undefined);

		await run({}, "attachments", "save", MESSAGE_ID, "--dir", saveDir());

		expect(errors).toEqual(["cannot open this one"]);
		expect(process.exitCode).toBe(1);
	});

	it("refuses an --index the message does not have", async () => {
		serve(await plaintextWith([{ name: "a.txt", text: "a" }]));

		await run({}, "attachments", "save", MESSAGE_ID, "--index", "4", "--dir", saveDir());

		expect(errors.join("\n")).toContain("no attachment 4");
		expect(process.exitCode).toBe(1);
	});
});

describe("rine attachments ls", () => {
	it("lists each file with its place and where it stands", async () => {
		serve(await plaintextWith([{ name: "main.py", text: "print(1)\n" }], { blobs: [blobEntry()] }));

		await run({}, "attachments", "ls", MESSAGE_ID);

		expect(tables[0]).toMatchObject([
			{ Index: 0, Name: "main.py", Details: "9 B, inline" },
			{ Index: 1, Name: "plan.pdf", Type: "application/pdf", Details: "1.2 MB" },
		]);
	});

	it("never prints a blob key, in either rendering", async () => {
		serve(await plaintextWith([], { blobs: [blobEntry()] }));

		await run({}, "attachments", "ls", MESSAGE_ID);
		await run({ json: true }, "attachments", "ls", MESSAGE_ID);

		expect(JSON.stringify([tables, json, lines])).not.toContain(KEY);
		expect(json[0]).toMatchObject({ attachments: [{ index: 0, kind: "blob", available: true }] });
	});
});

describe("rine files", () => {
	it("prints the usage and what would free space", async () => {
		served["/org/files/usage"] = {
			used_bytes: 5_000_000,
			limit_bytes: 100_000_000,
			frees_at: null,
			segments: { space_current: 1_000_000, superseded: 2_000_000, attachments_sent: 2_000_000 },
			pending_bytes: 0,
			suggestions: [{ kind: "superseded versions", count: 3, bytes_freed: 2_000_000, filter: {} }],
		};

		await run({}, "files", "usage");

		expect(lines[0]).toBe("Used: 5.0 MB of 100.0 MB");
		expect(tables[0]).toContainEqual({ Kind: "Sent attachments", Size: "2.0 MB" });
		expect(lines).toContain("Free 2.0 MB: 3 superseded versions");
	});

	it("passes the usage through under --json", async () => {
		const usage = { used_bytes: 1, limit_bytes: 2, frees_at: null, segments: {}, pending_bytes: 0, suggestions: [] };
		served["/org/files/usage"] = usage;

		await run({ json: true }, "files", "usage");

		expect(json).toEqual([usage]);
	});

	it("takes --agent for the agent whose uploads the breakdowns cover", async () => {
		const usage = { used_bytes: 1, limit_bytes: 2, frees_at: null, segments: {}, pending_bytes: 0, suggestions: [] };
		served["/org/files/usage"] = usage;

		await run({ json: true }, "files", "usage", "--agent", AGENT_ID);

		expect(errors).toEqual([]);
		expect(json).toEqual([usage]);
	});

	it("lists the agent's uploads and says how to see more", async () => {
		served["/blobs"] = {
			items: [
				{
					blob_id: "b1",
					purpose: "attachment",
					cipher_size: 10,
					charged_bytes: 2048,
					state: "gone",
					reason: "expired",
					created_at: "2026-01-07T10:00:00Z",
					expires_at: null,
					message_ids: ["m1", "m2"],
					space: null,
				},
			],
			next_cursor: "CUR",
		};

		await run({}, "files", "ls", "--limit", "1");

		expect(tables[0]).toMatchObject([{ Blob: "b1", Size: "2 KB", State: "gone (expired)", Messages: 2, Expires: "—" }]);
		expect(lines).toContain("More: rine files ls --cursor CUR");
	});
});
