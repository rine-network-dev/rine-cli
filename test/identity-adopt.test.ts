import * as fs from "node:fs";
import { join } from "node:path";
import {
	ConfigDirSource,
	readIdentityFile,
	resolveConfigDir,
} from "@rine-network/core";
import { FIXTURE_ORG_ID, seedOrgIdentity } from "@rine-network/core/testing";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import * as outputModule from "../src/output.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	useSandbox,
} from "./identity-sandbox.js";

useSandbox();

const HANDLE = "ops@acme.rine.network";
const AGENT_ID = "agent-1";

const run = (
	args: string[] = ["--confirm", HANDLE],
	globalOpts: Record<string, unknown> = {},
) =>
	makeProgram(registerIdentity, globalOpts).parseAsync([
		"node",
		"rine",
		"identity",
		"adopt",
		...args,
	]);

/** A project `.rine` a clone or copy brought: private, a profile, never bound here. */
function projectDir(record?: object, orgId = "org-1"): string {
	const dir = join(sandbox.project, ".rine");
	fs.mkdirSync(dir, { mode: 0o700 });
	const profile = {
		org_id: orgId,
		principal: `agent:${AGENT_ID}`,
		agent_id: AGENT_ID,
	};
	fs.writeFileSync(
		join(dir, "profiles.json"),
		JSON.stringify({ default: profile }),
		{ mode: 0o600 },
	);
	if (record !== undefined)
		fs.writeFileSync(join(dir, "identity.json"), JSON.stringify(record), {
			mode: 0o600,
		});
	return dir;
}

const copied = (extra: object = {}, orgId?: string) =>
	projectDir(
		{
			home: "/somewhere/else/.rine",
			created_at: "2026-01-02T03:04:05.000Z",
			handle: HANDLE,
			...extra,
		},
		orgId,
	);

function refusedWith(text: string): void {
	expect(vi.mocked(outputModule.printError)).toHaveBeenCalledWith(
		expect.stringContaining(text),
	);
	expect(process.exitCode).toBe(1);
}

describe("rine identity adopt", () => {
	it("re-records a copied project .rine, binds it and names who it acts as", async () => {
		const dir = copied();
		expect(resolveConfigDir().refused?.[0]?.copied_from).toBe(
			"/somewhere/else/.rine",
		);
		const log = vi.spyOn(console, "log");

		await run();

		const store = join(sandbox.home, ".config", "rine-ids", "project.ops");
		expect(fs.lstatSync(dir).isSymbolicLink()).toBe(true);
		expect(fs.realpathSync(dir)).toBe(store);
		expect(readIdentityFile(store)).toEqual({
			home: store,
			created_at: "2026-01-02T03:04:05.000Z",
			handle: HANDLE,
		});
		expect(resolveConfigDir()).toMatchObject({
			shown: dir,
			path: store,
			source: ConfigDirSource.Project,
		});
		const printed = String(log.mock.calls.at(-1)?.[0]);
		expect(printed).toContain(`handle ${HANDLE}, agent ${AGENT_ID}, org org-1`);
		expect(printed).toContain("Adopt only a folder you made yourself");
		expect(process.exitCode).toBeUndefined();
	});

	it("names the identity in its JSON answer", async () => {
		copied();
		const log = vi.spyOn(console, "log");

		await run(["--confirm", HANDLE], { json: true });

		expect(printedJson(log)).toMatchObject({
			ok: true,
			handle: HANDLE,
			agent_id: AGENT_ID,
			org_id: "org-1",
		});
	});

	it("refuses without --confirm, naming the identity, and binds nothing", async () => {
		const dir = copied();
		vi.spyOn(outputModule, "printError");

		await run([]);

		refusedWith(`handle ${HANDLE}, agent ${AGENT_ID}, org org-1`);
		expect(readIdentityFile(dir)?.home).toBe("/somewhere/else/.rine");
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Global);
	});

	it("refuses a --confirm that names another handle", async () => {
		copied();
		vi.spyOn(outputModule, "printError");

		await run(["--confirm", "someone@else.rine.network"]);

		refusedWith("without --confirm naming the identity");
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Global);
	});

	it("takes the agent id as the confirmation for a dir with no identity.json", async () => {
		const dir = projectDir();

		await run(["--confirm", AGENT_ID]);

		expect(readIdentityFile(dir)?.home).toBe(fs.realpathSync(dir));
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Project);
	});

	it("drops a planted owner dir that holds no org root", async () => {
		const dir = copied({ owner_dir: join(sandbox.root, "planted-owner") });

		await run();

		expect(readIdentityFile(dir)).not.toHaveProperty("owner_dir");
	});

	it("keeps an owner dir of this user's that holds the root of the folder's org", async () => {
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		const dir = copied({ owner_dir: ownerDir }, FIXTURE_ORG_ID);

		await run();

		expect(readIdentityFile(dir)?.owner_dir).toBe(ownerDir);
	});

	it("drops this user's own owner dir when it holds another org's root", async () => {
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		const dir = copied({ owner_dir: ownerDir }, "org-planted");

		await run();

		expect(readIdentityFile(dir)).not.toHaveProperty("owner_dir");
	});

	it("refuses a project .rine its group can write, and leaves it unmarked", async () => {
		const dir = projectDir();
		fs.chmodSync(dir, 0o770);
		vi.spyOn(outputModule, "printError");

		await run(["--confirm", AGENT_ID]);

		refusedWith("writable by its group");
		expect(fs.existsSync(join(dir, "identity.json"))).toBe(false);
	});

	it("refuses a project .rine owned by another user", async () => {
		const dir = projectDir();
		const me = fs.statSync(dir).uid;
		const realGetuid = process.getuid;
		process.getuid = () => me + 1;
		vi.spyOn(outputModule, "printError");

		try {
			await run(["--confirm", AGENT_ID]);
		} finally {
			process.getuid = realGetuid;
		}

		refusedWith("owned by another user");
		expect(fs.existsSync(join(dir, "identity.json"))).toBe(false);
	});

	it("refuses while the registry is unreadable, naming it, and leaves the folder unmarked", async () => {
		const dir = copied();
		fs.mkdirSync(join(sandbox.home, ".config", "rine"), { recursive: true });
		fs.writeFileSync(
			join(sandbox.home, ".config", "rine", "bound-dirs.json"),
			"not json",
			{ mode: 0o600 },
		);
		vi.spyOn(outputModule, "printError");

		await run();

		refusedWith("bound-dirs.json");
		expect(readIdentityFile(dir)?.home).toBe("/somewhere/else/.rine");
	});

	it("moves the folder into a free project entry, leaving identities the store holds alone", async () => {
		const dir = copied();
		const stores = ["ops", "project.ops"].map((name) =>
			join(sandbox.home, ".config", "rine-ids", name),
		);
		for (const store of stores) fs.mkdirSync(store, { recursive: true });

		await run();

		expect(fs.realpathSync(dir)).toBe(
			join(sandbox.home, ".config", "rine-ids", "project.ops-2"),
		);
		for (const store of stores) expect(fs.readdirSync(store)).toEqual([]);
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Project);
	});

	it("reads a linked identity.json in the folder as none, taking no hint from where it points", async () => {
		const ownerDir = join(sandbox.root, "owner");
		seedOrgIdentity(ownerDir);
		const dir = projectDir(undefined, FIXTURE_ORG_ID);
		const planted = join(sandbox.root, "planted.json");
		fs.writeFileSync(
			planted,
			JSON.stringify({
				home: "/elsewhere",
				created_at: "2020-01-01T00:00:00.000Z",
				owner_dir: ownerDir,
			}),
		);
		fs.symlinkSync(planted, join(dir, "identity.json"));

		await run(["--confirm", AGENT_ID]);

		const written = readIdentityFile(dir);
		expect(written).not.toHaveProperty("owner_dir");
		expect(written?.created_at).not.toBe("2020-01-01T00:00:00.000Z");
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Project);
	});

	it("says there is nothing to adopt when no project .rine was skipped", async () => {
		vi.spyOn(outputModule, "printError");

		await run();

		refusedWith("Nothing to adopt");
	});
});
