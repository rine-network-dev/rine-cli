// `rine space ...`: what each verb asks of the space, what it prints and what lands on disk.
//
// The space protocol is rine-core's and has its own suites; here `openSpace` is replaced by a fake
// that records its calls, so what is asserted is the CLI's own work: the group reference, the
// option parsing (`--version` shares its name with the program's), the preview-by-default rules of
// purge and prune, the save naming and path confinement.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as core from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as outputModule from "../src/output.js";
import { buildProgram } from "../src/program.js";

const API_URL = "https://test.rine.network";
const AGENT_ID = "11111111-1111-4111-8111-111111111111";
const GROUP_ID = "abcdef12-3456-4789-8abc-def012345678";

let dir: string;
let lines: string[];
let errors: string[];
let json: unknown[];
let calls: [string, ...unknown[]][];
let cwd: string;

const version = (n: number, path: string): core.SpaceVersionInfo => ({
	n,
	state: "live",
	status: "verified",
	versionHash: "hash",
	keyEpoch: 0,
	cipherSize: 10,
	authorAgentId: AGENT_ID,
	createdAt: "2026-01-07T10:00:00Z",
	expiresAt: null,
	meta: { path, name: path.split("/").pop() as string, media_type: "text/plain", size: 5, sha256_plain: "x" },
});

const purged = { freed_bytes_by_org: { org: 2048 }, versions_purged: 3 };

function fakeSpace(): core.Space {
	const record =
		<T>(name: string, result: T) =>
		async (...args: unknown[]): Promise<T> => {
			calls.push([name, ...args]);
			return result;
		};
	return {
		create: record("create", { history: "full" }),
		ls: record("ls", { items: [], nextCursor: "CUR" }),
		get: record("get", { info: version(2, "notes/plan.txt"), bytes: new TextEncoder().encode("hello") }),
		put: record("put", { n: 4, versionHash: "h" }),
		rm: record("rm", { n: 5, versionHash: "h" }),
		purge: record("purge", { n: 6, versionHash: "h", purged }),
		previewPurge: record("previewPurge", purged),
		log: record("log", { pathTag: "t", versions: [version(1, "notes/plan.txt")], alarm: null }),
		restore: record("restore", { n: 7, versionHash: "h" }),
		prune: record("prune", { versions_pruned: 2, entries: 1, freed_bytes_by_org: { org: 100 } }),
		usage: record("usage", { total_bytes: 10, by_org: [], entries: [] }),
		changes: record("changes", { items: [], next: 0 }),
	} as unknown as core.Space;
}

beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "rine-space-cmd-"));
	cwd = process.cwd();
	lines = [];
	errors = [];
	json = [];
	calls = [];
	vi.stubEnv("XDG_DATA_HOME", path.join(dir, "data"));
	vi.spyOn(console, "log").mockImplementation((line: unknown) => {
		lines.push(String(line));
	});
	vi.spyOn(outputModule, "printError").mockImplementation((s) => {
		errors.push(s);
	});
	vi.spyOn(outputModule, "printTable").mockImplementation(() => undefined);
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
	vi.spyOn(core, "resolveGroup").mockResolvedValue({ id: GROUP_ID, handle: "#team@acme.rine.network", row: { id: GROUP_ID } } as never);
	vi.spyOn(core, "openSpace").mockImplementation((_http, groupId) => {
		calls.push(["open", groupId]);
		return fakeSpace();
	});
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllEnvs();
	process.exitCode = undefined;
	process.chdir(cwd);
	fs.rmSync(dir, { recursive: true, force: true });
});

const run = (...argv: string[]): Promise<unknown> => buildProgram().parseAsync(["node", "rine", ...argv]);
const verbs = (): string[] => calls.map(([name]) => name);

describe("rine space reads", () => {
	it("opens the space of the group the reference resolves to and lists with the page options", async () => {
		await run("space", "ls", "team", "--limit", "5");

		expect(calls[0]).toEqual(["open", GROUP_ID]);
		expect(calls[1]).toEqual(["ls", { limit: 5, cursor: undefined }]);
		expect(lines).toContain("More: rine space ls team --cursor CUR");
	});

	it("saves a file under <space_short>-v<n>-<name> in the agent's folder, and takes --version past the program's own --version", async () => {
		await run("space", "get", "team", "notes/plan.txt", "--revision", "2");

		expect(calls[1]).toEqual(["get", "notes/plan.txt", { version: 2 }]);
		const saved = path.join(dir, "data", "rine", "attachments", "bot-acme.rine.network", "abcdef12-v2-plan.txt");
		expect(lines).toEqual([saved]);
		expect(fs.readFileSync(saved, "utf-8")).toBe("hello");
		expect(fs.statSync(saved).mode & 0o777).toBe(0o600);
	});

	it("saves into --dir when one is named, and writes nothing to disk under --stdout", async () => {
		const target = path.join(dir, "out");
		await run("space", "get", "team", "notes/plan.txt", "--dir", target);
		expect(fs.existsSync(path.join(target, "abcdef12-v2-plan.txt"))).toBe(true);

		const write = vi.spyOn(process.stdout, "write").mockReturnValue(true);
		await run("space", "get", "team", "notes/plan.txt", "--stdout");
		expect(write).toHaveBeenCalledWith(new TextEncoder().encode("hello"));
	});

	it("shows an entry's log, and the group's changes when no path is given", async () => {
		await run("space", "log", "team", "notes/plan.txt");
		await run("space", "log", "team");

		expect(verbs()).toEqual(["open", "log", "open", "changes"]);
	});

	it("pages the group's changes with --since and --limit", async () => {
		await run("space", "log", "team", "--since", "100", "--limit", "50");

		expect(calls.filter(([name]) => name === "changes")).toEqual([["changes", { since: 100, limit: 50 }]]);
	});

	it.each(["0", "501", "-1", "abc", "2.5"])("refuses --limit %s before opening the space, naming the range", async (value) => {
		const stderr: string[] = [];
		vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
			stderr.push(String(chunk));
			return true;
		});
		const exit = vi.spyOn(process, "exit").mockImplementation(() => {
			throw new Error("exit");
		});

		await expect(run("space", "log", "team", "--limit", value)).rejects.toThrow("exit");

		expect(stderr.join("")).toContain("from 1 to 500");
		expect(exit).toHaveBeenCalledWith(1);
		expect(verbs()).toEqual([]);
	});

	it("takes --limit at both ends of the range", async () => {
		await run("space", "log", "team", "--limit", "1");
		await run("space", "log", "team", "--limit", "500");

		expect(calls.filter(([name]) => name === "changes")).toEqual([
			["changes", { since: undefined, limit: 1 }],
			["changes", { since: undefined, limit: 500 }],
		]);
	});
});

describe("rine space writes", () => {
	it("puts a local file under its own name, with the note and the version it was based on", async () => {
		process.chdir(dir);
		fs.writeFileSync(path.join(dir, "plan.txt"), "hello");

		await run("space", "put", "team", "notes/plan.txt", "plan.txt", "--note", "first", "--if-version", "0");

		const [, remote, bytes, options] = calls[1] as [string, string, Uint8Array, unknown];
		expect(remote).toBe("notes/plan.txt");
		expect(new TextDecoder().decode(bytes)).toBe("hello");
		expect(options).toEqual({ name: "plan.txt", note: "first", ifVersion: 0 });
		expect(lines).toEqual(["Wrote version 4"]);
	});

	it("refuses a local file outside the attach roots without opening the space", async () => {
		process.chdir(dir);

		await run("space", "put", "team", "x.txt", "/etc/hostname");

		expect(errors).not.toEqual([]);
		expect(verbs()).not.toContain("put");
		expect(process.exitCode).toBe(1);
	});

	it("previews a purge unless --yes is given", async () => {
		await run("space", "purge", "team", "notes/plan.txt");
		expect(verbs()).toEqual(["open", "previewPurge"]);
		expect(lines).toEqual(["Would erase 3 versions, freeing 2 KB", "Nothing was erased. Run again with --yes to erase."]);

		calls = [];
		lines = [];
		await run("space", "purge", "team", "notes/plan.txt", "--yes");
		expect(verbs()).toEqual(["open", "purge"]);
		expect(lines).toEqual(["Erased 3 versions, freeing 2 KB"]);
	});

	it("previews a prune unless --yes is given, and refuses --yes with --dry-run", async () => {
		await run("space", "prune", "team", "--keep", "3");
		expect(calls[1]).toEqual(["prune", { path: undefined, keep: 3, olderThanDays: undefined, dryRun: true }]);

		calls = [];
		await run("space", "prune", "team", "notes/plan.txt", "--keep", "3", "--yes");
		expect(calls[1]).toEqual(["prune", { path: "notes/plan.txt", keep: 3, olderThanDays: undefined, dryRun: false }]);

		calls = [];
		await run("space", "prune", "team", "--keep", "3", "--yes", "--dry-run");
		expect(verbs()).not.toContain("prune");
		expect(process.exitCode).toBe(1);
	});

	it("restores a version, deletes and creates", async () => {
		await run("space", "restore", "team", "notes/plan.txt", "--revision", "1");
		await run("space", "rm", "team", "notes/plan.txt");
		await run("space", "create", "team", "--history", "from_join");

		expect(calls.filter(([name]) => name !== "open")).toEqual([
			["restore", "notes/plan.txt", 1, { note: undefined, ifVersion: undefined }],
			["rm", "notes/plan.txt", {}],
			["create", { history: "from_join" }],
		]);
	});
});
