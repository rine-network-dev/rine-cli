// `rine send` and `rine reply` with files: what is sealed, what reaches the server, and what stops first.
//
// The wire is the assertion: `sealForAgent` receives the payload that carries the manifest, and the
// POST body carries the cleartext `blob_ids` and `payload_schema` a blob needs. Files are real
// files in a temp directory named as the attach root, and the inline path uses the real builder.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerMessages } from "../src/commands/messages.js";
import * as outputModule from "../src/output.js";
import * as promptModule from "../src/prompt.js";

const API_URL = "https://test.rine.network";
const SENDER = "11111111-1111-4111-8111-111111111111";
const RECIPIENT = "22222222-2222-4222-8222-222222222222";
const EARLIER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const BLOB = "33333333-3333-4333-8333-333333333333";

let dir: string;
let configDir: string;
let errors: string[];
let tables: Record<string, unknown>[][];
let posts: [string, Record<string, unknown>][];

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "rine-send-attach-"));
	configDir = path.join(dir, "config");
	fs.mkdirSync(configDir);
	fs.writeFileSync(path.join(dir, "main.py"), "print(1)\n");
	fs.writeFileSync(path.join(dir, "notes.txt"), "some notes\n");
	vi.stubEnv("RINE_ATTACH_ROOTS", dir);
	errors = [];
	tables = [];
	posts = [];
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(outputModule, "printError").mockImplementation((s) => {
		errors.push(s);
	});
	vi.spyOn(outputModule, "printTable").mockImplementation((rows) => {
		tables.push(rows);
	});
	vi.spyOn(outputModule, "printJson").mockImplementation(() => {});
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(core.configDirAt(configDir));
	vi.spyOn(core, "resolveApiUrl").mockReturnValue(API_URL);
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue(path.join(dir, "owner"));
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core, "actingRoster").mockResolvedValue([{ id: SENDER, handle: "me@acme.rine.network" }] as never);
	vi.spyOn(core, "resolveAgent").mockResolvedValue({ agentId: SENDER });
	vi.spyOn(core, "agentKeysExist").mockReturnValue(true);
	vi.spyOn(core, "resolveToUuid").mockResolvedValue(RECIPIENT);
	vi.spyOn(core, "sealForAgent").mockResolvedValue({
		encrypted_payload: "ENC",
		encryption_version: "hpke-hybrid-v2",
		sender_signing_kid: `rine:${SENDER}`,
	} as never);
	vi.spyOn(core.HttpClient.prototype, "get").mockImplementation(async (route: string) => {
		if (route === `/messages/${EARLIER}`) {
			return { id: EARLIER, type: "rine.v1.dm", from_agent_id: RECIPIENT };
		}
		throw new core.RineApiError(404, "not found");
	});
	vi.spyOn(core.HttpClient.prototype, "post").mockImplementation(async (route: string, body?: unknown) => {
		posts.push([route, body as Record<string, unknown>]);
		return { id: "m1", conversation_id: "c1" };
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	process.exitCode = undefined;
	fs.rmSync(dir, { recursive: true, force: true });
});

function run(...argv: string[]): Promise<unknown> {
	const program = new Command();
	program.option("--json", "Output JSON");
	vi.spyOn(program, "opts").mockReturnValue({});
	registerMessages(program);
	return program.parseAsync(["node", "rine", ...argv]);
}

const send = (...argv: string[]) => run("send", "--to", RECIPIENT, ...argv);
const file = (name: string): string => path.join(dir, name);
const sealed = (): Record<string, unknown> => vi.mocked(core.sealForAgent).mock.calls[0]?.[3] as Record<string, unknown>;

describe("rine send --attach", () => {
	it("seals a text file inline, needs no --payload and sends no blob fields", async () => {
		await send("--attach", file("main.py"));

		expect(process.exitCode).toBeUndefined();
		expect(sealed()).toMatchObject({
			text: "[1 attachment: main.py (9 B)]",
			attachments: [{ kind: "inline", name: "main.py", text: "print(1)\n" }],
		});
		expect(posts).toHaveLength(1);
		expect(posts[0]?.[1]).not.toHaveProperty("blob_ids");
		expect(posts[0]?.[1]).not.toHaveProperty("payload_schema");
	});

	it("adds the files to the payload the caller gave", async () => {
		await send("--attach", file("main.py"), "--payload", '{"text":"see attached","ticket":7}');

		expect(sealed()).toMatchObject({ ticket: 7, text: "see attached\n\n[1 attachment: main.py (9 B)]" });
	});

	it("uploads a file forced to a blob and names it in the cleartext fields", async () => {
		const built = vi.spyOn(core, "buildAttachments").mockResolvedValue({
			payload: { text: "[1 attachment: main.py (9 B)]", attachments: [] },
			entries: [],
			blobIds: [BLOB],
			payloadSchema: core.ATTACHMENTS_SCHEMA,
		} as never);

		await send("--attach-blob", file("main.py"));

		expect(built.mock.calls[0]?.[1]).toMatchObject([{ name: "main.py", inline: false }]);
		expect(posts[0]?.[1]).toMatchObject({ blob_ids: [BLOB], payload_schema: core.ATTACHMENTS_SCHEMA });
	});

	it("attaches --replaces to the file typed after it", async () => {
		const built = vi.spyOn(core, "buildAttachments");

		await send("--attach", file("main.py"), "--replaces", `${EARLIER}:1`, "--attach", file("notes.txt"));

		const sources = built.mock.calls[0]?.[1] ?? [];
		expect(sources.map((source) => source.name)).toEqual(["main.py", "notes.txt"]);
		expect(sources[0]?.replaces).toBeUndefined();
		expect(sources[1]?.replaces).toEqual({ message_id: EARLIER, index: 1 });
	});

	it("refuses x402 types before reading anything", async () => {
		await send("--attach", file("main.py"), "--type", core.X402_MESSAGE_TYPE.PAYMENT_REQUIRED, "--payload", "{}");

		expect(errors.join("\n")).toContain("x402 messages cannot carry attachments");
		expect(process.exitCode).toBe(2);
		expect(posts).toEqual([]);
	});

	it("refuses a path outside the attach roots without sending", async () => {
		await send("--attach", "/etc/hostname");

		expect(process.exitCode).not.toBeUndefined();
		expect(posts).toEqual([]);
	});

	it("still requires a payload when nothing is attached", async () => {
		await send();

		expect(errors.join("\n")).toContain("Provide --payload or --payload-file");
		expect(process.exitCode).toBe(2);
	});

	it("lists what would leave and sends nothing with --dry-run", async () => {
		const built = vi.spyOn(core, "buildAttachments");

		await send("--attach", file("main.py"), "--attach-blob", file("notes.txt"), "--dry-run");

		expect(posts).toEqual([]);
		expect(built).not.toHaveBeenCalled();
		expect(core.sealForAgent).not.toHaveBeenCalled();
		expect(tables[0]).toMatchObject([
			{ Name: "main.py", Size: "9 B", Kind: "inline" },
			{ Name: "notes.txt", Size: "11 B", Kind: "blob" },
		]);
		expect(String(tables[0]?.[0]?.Path)).toBe(fs.realpathSync(file("main.py")));
	});
});

describe("rine send --attach: the first files to a new recipient", () => {
	beforeEach(() => {
		for (const stream of [process.stdin, process.stdout]) {
			Object.defineProperty(stream, "isTTY", { value: true, configurable: true });
		}
	});

	afterEach(() => {
		for (const stream of [process.stdin, process.stdout]) Reflect.deleteProperty(stream, "isTTY");
	});

	it("asks a person once and remembers the yes", async () => {
		const ask = vi.spyOn(promptModule, "promptConfirm").mockResolvedValue(true);

		await send("--attach", file("main.py"));
		await send("--attach", file("notes.txt"));

		expect(ask).toHaveBeenCalledTimes(1);
		expect(posts).toHaveLength(2);
	});

	it("sends nothing when the answer is no", async () => {
		vi.spyOn(promptModule, "promptConfirm").mockResolvedValue(false);

		await send("--attach", file("main.py"));

		expect(posts).toEqual([]);
		expect(core.sealForAgent).not.toHaveBeenCalled();
		expect(console.error).toHaveBeenCalledWith("Not sent.");
	});

	it("asks again after a no, because nothing was remembered", async () => {
		const ask = vi.spyOn(promptModule, "promptConfirm").mockResolvedValueOnce(false).mockResolvedValueOnce(true);

		await send("--attach", file("main.py"));
		await send("--attach", file("main.py"));

		expect(ask).toHaveBeenCalledTimes(2);
		expect(posts).toHaveLength(1);
	});
});

describe("rine reply --attach", () => {
	const reply = (...argv: string[]) => run("reply", EARLIER, ...argv);

	it("seals the files for the original's sender and posts the cleartext fields", async () => {
		vi.spyOn(core, "buildAttachments").mockResolvedValue({
			payload: { text: "[1 attachment: main.py (9 B)]", attachments: [] },
			entries: [],
			blobIds: [BLOB],
			payloadSchema: core.ATTACHMENTS_SCHEMA,
		} as never);

		await reply("--attach", file("main.py"));

		expect(process.exitCode).toBeUndefined();
		expect(vi.mocked(core.sealForAgent).mock.calls[0]?.[2]).toEqual({
			senderAgentId: SENDER,
			recipientAgentId: RECIPIENT,
		});
		expect(posts[0]?.[0]).toBe(`/messages/${EARLIER}/reply`);
		expect(posts[0]?.[1]).toMatchObject({ blob_ids: [BLOB], payload_schema: core.ATTACHMENTS_SCHEMA });
	});

	it("refuses when the reply would carry an x402 type", async () => {
		await reply("--attach", file("main.py"), "--type", core.X402_MESSAGE_TYPE.RECEIPT);

		expect(errors.join("\n")).toContain("x402 messages cannot carry attachments");
		expect(posts).toEqual([]);
	});
});
