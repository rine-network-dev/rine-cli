import * as fs from "node:fs";
import { join } from "node:path";
import {
	readBoundDirs,
	readIdentityFile,
	recordBoundDir,
	writeIdentityFile,
} from "@rine-network/core";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import * as identityFiles from "../src/identity-files.js";
import * as outputModule from "../src/output.js";
import { makeProgram, sandbox, useSandbox } from "./identity-sandbox.js";

useSandbox();

const HANDLE = "ops@acme.rine.network";
const AGENT_ID = "agent-1";
const PROFILES = JSON.stringify({
	default: { org_id: "org-1", principal: `agent:${AGENT_ID}`, agent_id: AGENT_ID },
});

const run = (confirm = HANDLE) =>
	makeProgram(registerIdentity).parseAsync([
		"node",
		"rine",
		"identity",
		"adopt",
		"--confirm",
		confirm,
	]);

const store = (name = "project.ops") => join(sandbox.home, ".config", "rine-ids", name);
const link = () => join(sandbox.project, ".rine");
const mode = (path: string) => fs.lstatSync(path).mode & 0o777;
/** The store entry the registry records the project link as bound to. */
const recordedEntry = () => readBoundDirs()[link()]?.store_entry;
/** The folder adopt set aside while it links, or undefined when there is none. */
const aside = () => {
	const name = fs.readdirSync(sandbox.project).find((n) => n.startsWith(".rine.adopting-"));
	return name === undefined ? undefined : join(sandbox.project, name);
};

/** A real project `.rine` folder a clone brought, holding a handle and a keys dir. */
function folder(record: object = { handle: HANDLE }): string {
	const dir = link();
	fs.mkdirSync(join(dir, "keys"), { recursive: true, mode: 0o700 });
	fs.writeFileSync(join(dir, "profiles.json"), PROFILES, { mode: 0o600 });
	fs.writeFileSync(join(dir, "keys", "agent.key"), "secret", { mode: 0o640 });
	fs.writeFileSync(
		join(dir, "identity.json"),
		JSON.stringify({ home: "/elsewhere/.rine", created_at: "2026-01-02T03:04:05.000Z", ...record }),
		{ mode: 0o600 },
	);
	return dir;
}

function refusedAndUntouched(text: string, dir: string): void {
	expect(vi.mocked(outputModule.printError)).toHaveBeenCalledWith(
		expect.stringContaining(text),
	);
	expect(process.exitCode).toBe(1);
	expect(fs.lstatSync(dir).isDirectory()).toBe(true);
	expect(fs.readFileSync(join(dir, "keys", "agent.key"), "utf8")).toBe("secret");
	expect(fs.readdirSync(join(sandbox.home, ".config", "rine-ids"))).toEqual([]);
}

describe("rine identity adopt of a real folder", () => {
	it("keeps file modes and makes every copied folder 0700", async () => {
		const dir = folder();
		fs.chmodSync(join(dir, "keys"), 0o750);

		await run();

		expect(fs.realpathSync(dir)).toBe(store());
		expect(mode(join(store(), "keys"))).toBe(0o700);
		expect(mode(join(store(), "keys", "agent.key"))).toBe(0o640);
		expect(mode(join(store(), "profiles.json"))).toBe(0o600);
		expect(recordedEntry()).toBe("project.ops");
		expect(fs.readdirSync(sandbox.project)).toEqual([".rine"]);
	});

	it("refuses a folder holding a link, and copies nothing", async () => {
		const dir = folder();
		fs.symlinkSync(join(sandbox.root, "outside"), join(dir, "keys", "planted"));
		vi.spyOn(outputModule, "printError");

		await run();

		refusedAndUntouched("keys/planted is a symbolic link", dir);
	});

	it("refuses a folder holding a file others can write, and copies nothing", async () => {
		const dir = folder();
		fs.chmodSync(join(dir, "keys", "agent.key"), 0o602);
		vi.spyOn(outputModule, "printError");

		await run();

		refusedAndUntouched("keys/agent.key is writable by its group or by others", dir);
	});

	it("puts the folder back and removes the copy when the link cannot be made", async () => {
		const dir = folder();
		vi.spyOn(identityFiles, "linkProject").mockImplementation(() => {
			throw new Error("no links here");
		});
		vi.spyOn(outputModule, "printError");

		await run();

		refusedAndUntouched("no links here", dir);
		expect(fs.readdirSync(sandbox.project)).toEqual([".rine"]);
	});

	it("keeps the folder it set aside out of git while it links", async () => {
		folder();
		const real = identityFiles.linkProject;
		let ignored: string | undefined;
		vi.spyOn(identityFiles, "linkProject").mockImplementation((entry, at) => {
			ignored = fs.readFileSync(join(aside() as string, ".gitignore"), "utf8");
			return real(entry, at);
		});

		await run();

		expect(ignored).toBe("*\n");
		expect(aside()).toBeUndefined();
	});

	it("still adopts, and says so, when the old folder cannot be removed", async () => {
		const dir = folder();
		const real = identityFiles.linkProject;
		vi.spyOn(identityFiles, "linkProject").mockImplementation((entry, at) => {
			fs.chmodSync(join(aside() as string, "rine", "keys"), 0o500);
			return real(entry, at);
		});
		const printError = vi.spyOn(outputModule, "printError");

		await run();
		const left = aside() as string;
		fs.chmodSync(join(left, "rine", "keys"), 0o700);

		expect(printError).toHaveBeenCalledWith(expect.stringContaining(`could not remove the old folder ${left}`));
		expect(fs.realpathSync(dir)).toBe(store());
		expect(readIdentityFile(store())?.handle).toBe(HANDLE);
		expect(recordedEntry()).toBe("project.ops");
		expect(process.exitCode).toBeUndefined();
	});

	it("takes only the agent id as --confirm when identity.json names no handle", async () => {
		const dir = folder({ handle: undefined });
		vi.spyOn(outputModule, "printError");

		await run(HANDLE);

		expect(fs.lstatSync(dir).isSymbolicLink()).toBe(false);
		expect(process.exitCode).toBe(1);
		process.exitCode = undefined;

		await run(AGENT_ID);

		expect(fs.realpathSync(dir)).toBe(store("project.agent-1"));
		expect(readIdentityFile(store("project.agent-1"))?.handle).toBeUndefined();
	});
});

describe("rine identity adopt of a copied link", () => {
	it("records the link when the place it is also bound at is", async () => {
		const entry = store("own");
		fs.mkdirSync(entry, { recursive: true, mode: 0o700 });
		fs.writeFileSync(join(entry, "profiles.json"), PROFILES, { mode: 0o600 });
		writeIdentityFile(entry, { home: entry, created_at: "2026-01-02T03:04:05.000Z", handle: HANDLE });
		const original = join(sandbox.root, "original", ".rine");
		fs.mkdirSync(join(sandbox.root, "original"));
		fs.symlinkSync(entry, original, "dir");
		recordBoundDir(original);
		fs.symlinkSync(entry, link(), "dir");

		await run();

		expect(recordedEntry()).toBe("own");
	});
});
