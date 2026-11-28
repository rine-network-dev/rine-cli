import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import {
	FIXTURE_ORG_ID,
	publishedKeys,
	seedAgentKeys,
	seedAgentRuntime,
	seedOrgIdentity,
} from "@rine-network/core/testing";
import {
	type MockInstance,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import { claimProjectEntry } from "../src/identity-files.js";
import * as outputModule from "../src/output.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	useSandbox,
} from "./identity-sandbox.js";

const EXISTING_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const OTHER_ROOT = new Uint8Array(32).fill(9);

useSandbox();

let posts: { path: string; body: Record<string, unknown> }[];
let postFailure: Error | undefined;

beforeEach(() => {
	vi.spyOn(core, "resolveApiUrl").mockReturnValue("https://test.rine.network");
	posts = [];
	postFailure = undefined;
	vi.spyOn(core.HttpClient.prototype, "post").mockImplementation(
		async (path: string, body?: unknown) => {
			const sent = (body ?? {}) as Record<string, unknown>;
			posts.push({ path, body: sent });
			if (path !== "/agents") return {};
			if (postFailure !== undefined) throw postFailure;
			return {
				id: sent.id,
				name: sent.name,
				handle: `${String(sent.name)}@acme.rine.network`,
			};
		},
	);
});

/** An org root the current dir reaches through `RINE_OWNER_DIR`. */
function withOwnerRoot(): string {
	const ownerDir = join(sandbox.root, "owner");
	seedOrgIdentity(ownerDir);
	vi.stubEnv("RINE_OWNER_DIR", ownerDir);
	return ownerDir;
}

async function run(globalOpts: Record<string, unknown>, ...args: string[]) {
	const log = vi.spyOn(console, "log");
	await makeProgram(registerIdentity, globalOpts).parseAsync([
		"node",
		"rine",
		"identity",
		"new",
		...args,
	]);
	return log;
}

const storeDir = (name: string) =>
	join(sandbox.home, ".config", "rine-ids", name);

describe("rine identity new", () => {
	it("makes a named identity in the store under the current org", async () => {
		withOwnerRoot();

		const out = printedJson(await run({ json: true }, "alpha"));

		const dir = storeDir("alpha");
		const profile = core.getProfile(dir, "default");
		expect(out).toMatchObject({
			name: "alpha",
			path: dir,
			handle: "alpha@acme.rine.network",
		});
		expect(profile?.principal).toBe(`agent:${out.agent_id}`);
		expect(core.agentKeysExist(dir, String(out.agent_id))).toBe(true);
		expect(core.readIdentityFile(dir)).toMatchObject({
			home: fs.realpathSync(dir),
			handle: "alpha@acme.rine.network",
		});
		expect(core.readIdentityFile(dir)).not.toHaveProperty("owner_dir");
		expect(fs.readFileSync(join(dir, ".gitignore"), "utf-8")).toBe("*\n");
		expect(posts.find((p) => p.path === "/agents")?.body.name).toBe("alpha");
	});

	it("keeps the identity in the store and links ./.rine to it with --here", async () => {
		withOwnerRoot();

		await run({}, "alpha", "--here");

		const dir = join(sandbox.project, ".rine");
		const entry = storeDir("project.alpha");
		expect(fs.lstatSync(dir).isSymbolicLink()).toBe(true);
		expect(fs.realpathSync(dir)).toBe(entry);
		expect(core.getProfile(entry, "default")?.principal).toMatch(/^agent:/);
		expect(core.readIdentityFile(entry)?.home).toBe(entry);
		expect(core.resolveConfigDir()).toMatchObject({
			shown: dir,
			source: "project",
		});
		expect(core.readBoundDirs()[dir]?.store_entry).toBe("project.alpha");
	});

	it("links --here at the project dir the walk reads, not at the cwd below it", async () => {
		withOwnerRoot();
		const below = join(sandbox.project, "sub");
		fs.mkdirSync(below);
		vi.spyOn(process, "cwd").mockReturnValue(below);

		await run({}, "alpha", "--here");

		const link = join(sandbox.project, ".rine");
		expect(fs.realpathSync(link)).toBe(storeDir("project.alpha"));
		expect(fs.existsSync(join(below, ".rine"))).toBe(false);
		expect(core.resolveConfigDir()).toMatchObject({ shown: link, source: "project" });
	});

	it("resolves the config dir once", async () => {
		withOwnerRoot();
		const resolved = vi.spyOn(core, "resolveConfigDir");

		await run({}, "alpha");

		expect(resolved).toHaveBeenCalledTimes(1);
	});

	it("keeps a --here identity under a free project entry when its name is taken, with the handle it asked for", async () => {
		withOwnerRoot();
		fs.mkdirSync(storeDir("alpha"), { recursive: true });
		fs.mkdirSync(storeDir("project.alpha"), { recursive: true });

		const out = printedJson(await run({ json: true }, "alpha", "--here"));

		const link = join(sandbox.project, ".rine");
		expect(fs.realpathSync(link)).toBe(storeDir("project.alpha-2"));
		expect(out).toMatchObject({ handle: "alpha@acme.rine.network" });
		expect(posts.find((p) => p.path === "/agents")?.body.name).toBe("alpha");
	});

	it("leaves the plain name free after --here, for new and refused by bind", async () => {
		withOwnerRoot();
		await run({}, "alpha", "--here");
		const printError = vi.spyOn(outputModule, "printError");

		await makeProgram(registerIdentity).parseAsync([
			"node",
			"rine",
			"identity",
			"bind",
			"alpha",
		]);

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("No identity named 'alpha'"),
		);
		process.exitCode = undefined;

		await run({}, "alpha");

		expect(core.readIdentityFile(storeDir("alpha"))?.handle).toBe(
			"alpha@acme.rine.network",
		);
		expect(process.exitCode).toBeUndefined();
	});

	it("gives two claims racing for one name an entry each", () => {
		fs.mkdirSync(join(sandbox.home, ".config", "rine-ids"), {
			recursive: true,
		});

		const first = claimProjectEntry("alpha");
		const second = claimProjectEntry("alpha");

		expect([first, second]).toEqual([
			storeDir("project.alpha"),
			storeDir("project.alpha-2"),
		]);
	});

	it("makes --here again after the project's .rine was removed", async () => {
		withOwnerRoot();
		await run({}, "alpha", "--here");
		fs.unlinkSync(join(sandbox.project, ".rine"));

		await run({}, "alpha", "--here");

		expect(fs.realpathSync(join(sandbox.project, ".rine"))).toBe(
			storeDir("project.alpha-2"),
		);
		expect(core.resolveConfigDir().source).toBe("project");
		expect(process.exitCode).toBeUndefined();
	});

	it("leaves no identity store behind when the first --here fails", async () => {
		withOwnerRoot();
		postFailure = new Error("server said no");

		await run({}, "alpha", "--here");

		expect(fs.existsSync(join(sandbox.home, ".config", "rine-ids"))).toBe(
			false,
		);
	});

	it("removes the store entry and the link it made with --here when the create fails", async () => {
		withOwnerRoot();
		postFailure = new Error("server said no");

		await run({}, "alpha", "--here");

		expect(fs.existsSync(storeDir("project.alpha"))).toBe(false);
		expect(
			fs.lstatSync(join(sandbox.project, ".rine"), { throwIfNoEntry: false }),
		).toBeUndefined();
		expect(process.exitCode).toBe(1);
	});

	it("keeps the identity and names adopt when marking it fails with --here, and says it is not bound", async () => {
		withOwnerRoot();
		vi.spyOn(core, "writeIdentityFile").mockImplementation(() => {
			throw new Error("disk full");
		});
		const printError = vi.spyOn(outputModule, "printError");

		const log = await run({ json: true }, "alpha", "--here");

		expect(
			fs.existsSync(join(storeDir("project.alpha"), "profiles.json")),
		).toBe(true);
		expect(fs.lstatSync(join(sandbox.project, ".rine")).isSymbolicLink()).toBe(
			true,
		);
		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining(
				"disk full\nOnce that is fixed, run here: rine identity adopt --confirm alpha@acme.rine.network",
			),
		);
		expect(printedJson(log)).toMatchObject({ bound: false });
		expect(process.exitCode).toBe(1);
	});

	it("passes on the owner dir hint of the directory it was run from", async () => {
		const ownerDir = withOwnerRoot();
		const here = join(sandbox.home, ".config", "rine");
		fs.mkdirSync(here, { recursive: true });
		core.writeIdentityFile(here, {
			home: here,
			owner_dir: ownerDir,
			created_at: "2026-01-01T00:00:00Z",
		});

		await run({}, "alpha");

		expect(core.readIdentityFile(storeDir("alpha"))?.owner_dir).toBe(ownerDir);
	});

	it("refuses a name the store already holds", async () => {
		withOwnerRoot();
		fs.mkdirSync(storeDir("alpha"), { recursive: true });
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("already exists"),
		);
		expect(process.exitCode).toBe(1);
		expect(posts).toEqual([]);
	});

	it("refuses --here when .rine exists, and leaves it alone", async () => {
		withOwnerRoot();
		const existing = join(sandbox.project, ".rine");
		fs.mkdirSync(existing);
		fs.writeFileSync(join(existing, "keep"), "x");
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--here");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("already exists"),
		);
		expect(fs.readFileSync(join(existing, "keep"), "utf-8")).toBe("x");
		expect(posts).toEqual([]);
	});

	it("refuses --here while the registry is unreadable, before making anything", async () => {
		withOwnerRoot();
		const config = join(sandbox.home, ".config", "rine");
		fs.mkdirSync(config, { recursive: true });
		fs.writeFileSync(join(config, "bound-dirs.json"), "not json", {
			mode: 0o600,
		});
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--here");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("bound-dirs.json"),
		);
		expect(fs.existsSync(join(sandbox.project, ".rine"))).toBe(false);
		expect(posts).toEqual([]);
	});

	it("refuses --here in the home directory", async () => {
		withOwnerRoot();
		vi.stubEnv("CLAUDE_PROJECT_DIR", sandbox.home);
		vi.spyOn(process, "cwd").mockReturnValue(sandbox.home);
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--here");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("home directory"),
		);
		expect(fs.existsSync(join(sandbox.home, ".rine"))).toBe(false);
	});

	it("names the owner dir when this directory holds no org root", async () => {
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("RINE_OWNER_DIR"),
		);
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
		expect(posts).toEqual([]);
	});

	it("removes the directory it made when the create fails", async () => {
		withOwnerRoot();
		postFailure = new Error("server said no");
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("server said no"),
		);
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
		expect(process.exitCode).toBe(1);
	});

	it("refuses a name that is not a slug", async () => {
		withOwnerRoot();
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "Not A Slug");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("Invalid name"),
		);
		expect(posts).toEqual([]);
	});
});

describe("rine identity new --org new", () => {
	beforeEach(() => {
		vi.spyOn(process.stdout, "write").mockReturnValue(true);
		vi.spyOn(process.stderr, "write").mockReturnValue(true);
	});

	const flags = [
		"--org",
		"new",
		"--email",
		"a@example.org",
		"--org-name",
		"Acme",
		"--slug",
		"acme",
	];

	function stubRegistration() {
		return vi
			.spyOn(core, "performRegistration")
			.mockImplementation(async (_url, dirs) => {
				seedOrgIdentity(dirs.ownerDir);
				return {
					org_id: FIXTURE_ORG_ID,
					org_words: "w",
					phrase_path: join(dirs.ownerDir, "recovery-phrase.txt"),
				};
			});
	}

	it("keeps the new org's root in its own owner dir and points the identity at it", async () => {
		const registration = stubRegistration();

		await run({}, "alpha", ...flags);

		const ownerDir = join(sandbox.home, ".config", "rine-owners", "acme");
		expect(registration).toHaveBeenCalledWith(
			"https://test.rine.network",
			{ configDir: storeDir("alpha"), ownerDir },
			"default",
			{ email: "a@example.org", slug: "acme", name: "Acme" },
			expect.any(Function),
		);
		expect(fs.existsSync(join(ownerDir, "root.key"))).toBe(true);
		expect(fs.existsSync(join(storeDir("alpha"), "root.key"))).toBe(false);
		expect(core.readIdentityFile(storeDir("alpha"))?.owner_dir).toBe(ownerDir);
		expect(core.getProfile(storeDir("alpha"), "default")?.principal).toMatch(
			/^agent:/,
		);
	});

	it("refuses an owner dir inside a git tree before registering anything", async () => {
		fs.mkdirSync(join(sandbox.home, ".git"));
		const registration = stubRegistration();
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", ...flags);

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("git worktree"),
		);
		expect(registration).not.toHaveBeenCalled();
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
	});

	it("needs the org's email, name and slug", async () => {
		const registration = stubRegistration();
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--org", "new");

		expect(printError).toHaveBeenCalledWith(expect.stringContaining("--email"));
		expect(registration).not.toHaveBeenCalled();
	});

	it("says the root is kept when the agent create fails after the org exists", async () => {
		stubRegistration();
		postFailure = new Error("server said no");
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", ...flags);

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("root is kept in"),
		);
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
		expect(
			fs.existsSync(
				join(sandbox.home, ".config", "rine-owners", "acme", "root.key"),
			),
		).toBe(true);
	});
});

describe("rine identity new --agent", () => {
	let keysRoot: Uint8Array | undefined;
	let groupReads: MockInstance<typeof core.HttpClient.prototype.get>;

	beforeEach(() => {
		keysRoot = undefined;
		groupReads = vi.spyOn(core.HttpClient.prototype, "get").mockImplementation(
			async (path: string, params?: unknown) => {
				if (path === "/agents")
					return {
						items: [
							{ id: EXISTING_ID, name: "ops", handle: "ops@acme.rine.network" },
						],
					};
				if (path === "/groups") return { items: [] };
				if (path === "/orgs/me/branches")
					return { branches: [{ name: "main" }] };
				if (path === `/agents/${EXISTING_ID}/keys`) {
					if ((params as { gen?: number } | undefined)?.gen !== undefined)
						throw new core.RineApiError(404, "no");
					return publishedKeys(EXISTING_ID, 0, keysRoot);
				}
				throw new Error(`unexpected GET ${path}`);
			},
		);
	});

	it("re-derives the agent into the new identity and takes its seats", async () => {
		withOwnerRoot();

		const log = await run({}, "alpha", "--agent", "ops");

		const dir = storeDir("alpha");
		expect(core.agentKeysExist(dir, EXISTING_ID)).toBe(true);
		expect(core.getProfile(dir, "default")?.agent_id).toBe(EXISTING_ID);
		expect(groupReads).toHaveBeenCalledWith("/groups", undefined, {
			"X-Rine-Agent": EXISTING_ID,
		});
		expect(posts).toEqual([]);
		const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
		expect(printed).toContain("Two directories now hold this agent");
	});

	it("refuses an agent whose keys do not belong to this org's root", async () => {
		withOwnerRoot();
		keysRoot = OTHER_ROOT;
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--agent", "ops");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("Cannot take over ops"),
		);
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
		expect(groupReads).not.toHaveBeenCalledWith("/groups", undefined, expect.anything());
	});

	it("refuses --move for the agent the current directory acts as", async () => {
		withOwnerRoot();
		const current = join(sandbox.home, ".config", "rine");
		seedAgentRuntime(current, EXISTING_ID);
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--agent", "ops", "--move");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("no identity"),
		);
		expect(core.agentKeysExist(current, EXISTING_ID)).toBe(true);
		expect(fs.existsSync(storeDir("alpha"))).toBe(false);
	});

	it("removes the agent's keys from the current directory with --move", async () => {
		withOwnerRoot();
		const current = join(sandbox.home, ".config", "rine");
		seedAgentKeys(current, EXISTING_ID);

		const log = await run({}, "alpha", "--agent", "ops", "--move");

		expect(core.agentKeysExist(current, EXISTING_ID)).toBe(false);
		expect(core.agentKeysExist(storeDir("alpha"), EXISTING_ID)).toBe(true);
		const printed = log.mock.calls.map((call) => String(call[0])).join("\n");
		expect(printed).not.toContain("Two directories");
	});

	it("keeps the moved keys in ./.rine and names adopt when recording it fails", async () => {
		withOwnerRoot();
		const current = join(sandbox.home, ".config", "rine");
		seedAgentKeys(current, EXISTING_ID);
		vi.spyOn(core, "recordBoundDir").mockImplementation(() => {
			throw new Error("disk full");
		});
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--agent", "ops", "--move", "--here");

		const here = join(sandbox.project, ".rine");
		expect(core.agentKeysExist(here, EXISTING_ID)).toBe(true);
		expect(core.agentKeysExist(current, EXISTING_ID)).toBe(false);
		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining(
				"disk full\nOnce that is fixed, run here: rine identity adopt --confirm ops@acme.rine.network",
			),
		);
		expect(process.exitCode).toBe(1);
	});

	it("needs --agent for --move", async () => {
		withOwnerRoot();
		const printError = vi.spyOn(outputModule, "printError");

		await run({}, "alpha", "--move");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("--move needs --agent"),
		);
	});
});
