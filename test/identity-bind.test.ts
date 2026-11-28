import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
import {
	ConfigDirSource,
	readBoundDirs,
	resolveConfigDir,
} from "@rine-network/core";
import { describe, expect, it, vi } from "vitest";
import { registerIdentity } from "../src/commands/identity.js";
import { writeIdentityMarkers } from "../src/identity-files.js";
import * as outputModule from "../src/output.js";
import { makeProgram, sandbox, useSandbox } from "./identity-sandbox.js";

useSandbox();

const run = (...args: string[]) =>
	makeProgram(registerIdentity).parseAsync([
		"node",
		"rine",
		"identity",
		...args,
	]);

function makeStoreEntry(name: string): string {
	const dir = join(sandbox.home, ".config", "rine-ids", name);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	writeIdentityMarkers(dir, {});
	return dir;
}

const link = () => join(sandbox.project, ".rine");

describe("rine identity bind", () => {
	it("links .rine to the store entry", async () => {
		const store = makeStoreEntry("alpha");

		await run("bind", "alpha");

		expect(fs.readlinkSync(link())).toBe(store);
		expect(process.exitCode).toBeUndefined();
	});

	it("makes a link the project walk adopts", async () => {
		const store = makeStoreEntry("alpha");
		fs.writeFileSync(join(store, "profiles.json"), "{}");

		await run("bind", "alpha");

		expect(resolveConfigDir()).toMatchObject({
			shown: link(),
			path: store,
			source: ConfigDirSource.Project,
		});
	});

	it("records an existing link to the same entry, so the walk adopts it", async () => {
		const store = makeStoreEntry("alpha");
		fs.writeFileSync(join(store, "profiles.json"), "{}");
		fs.symlinkSync(store, link(), "dir");
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Global);

		await run("bind", "alpha");

		expect(resolveConfigDir().source).toBe(ConfigDirSource.Project);
	});

	it("refuses a store entry without identity.json, which a project would ignore", async () => {
		const store = makeStoreEntry("alpha");
		fs.rmSync(join(store, "identity.json"));
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("rine identity new alpha"),
		);
		expect(fs.existsSync(link())).toBe(false);
		expect(process.exitCode).toBe(1);
	});

	it("does nothing when .rine already links there", async () => {
		const store = makeStoreEntry("alpha");
		fs.symlinkSync(store, link(), "dir");

		await run("bind", "alpha");

		expect(fs.readlinkSync(link())).toBe(store);
		expect(process.exitCode).toBeUndefined();
	});

	it("refuses to replace a link to another identity, naming it, its agent and the fix", async () => {
		const other = makeStoreEntry("beta");
		core.writeIdentityFile(other, {
			home: other,
			handle: "bot@acme.rine.network",
			created_at: "2026-01-01T00:00:00Z",
		});
		makeStoreEntry("alpha");
		fs.symlinkSync(other, link(), "dir");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			`${link()} already uses the identity 'beta' (agent bot@acme.rine.network). Run \`rine identity unbind\` here, then \`rine identity bind alpha\`.`,
		);
		expect(fs.readlinkSync(link())).toBe(other);
		expect(process.exitCode).toBe(1);
	});

	it("says 'unknown agent' when the identity it already uses cannot be read", async () => {
		makeStoreEntry("alpha");
		fs.symlinkSync(join(sandbox.home, ".config", "rine-ids", "gone"), link(), "dir");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("already uses the identity 'gone' (agent unknown agent)"),
		);
		expect(process.exitCode).toBe(1);
	});

	it("links the project dir the walk reads, not the cwd below it", async () => {
		const store = makeStoreEntry("alpha");
		const below = join(sandbox.project, "sub");
		fs.mkdirSync(below);
		vi.spyOn(process, "cwd").mockReturnValue(below);

		await run("bind", "alpha");

		expect(fs.readlinkSync(link())).toBe(store);
		expect(fs.existsSync(join(below, ".rine"))).toBe(false);
	});

	it("refuses to bind in the home directory", async () => {
		makeStoreEntry("alpha");
		vi.stubEnv("CLAUDE_PROJECT_DIR", sandbox.home);
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(core.projectLinkRefusal());
		expect(fs.existsSync(join(sandbox.home, ".rine"))).toBe(false);
		expect(process.exitCode).toBe(1);
	});

	it.each(["../x", "project.alpha", "Alpha"])("refuses the malformed name %s before any lookup", async (name) => {
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", name);

		expect(printError).toHaveBeenCalledWith(expect.stringContaining("Invalid name"));
		expect(process.exitCode).toBe(1);
	});

	it("refuses when .rine is a real directory", async () => {
		makeStoreEntry("alpha");
		fs.mkdirSync(link());
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("real directory"),
		);
		expect(fs.lstatSync(link()).isDirectory()).toBe(true);
		expect(process.exitCode).toBe(1);
	});

	it("refuses an identity the store does not hold", async () => {
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "ghost");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("rine identity new ghost"),
		);
		expect(fs.existsSync(link())).toBe(false);
		expect(process.exitCode).toBe(1);
	});

	it("names the environment variable on Windows and links nothing", async () => {
		makeStoreEntry("alpha");
		vi.spyOn(process, "platform", "get").mockReturnValue("win32");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining(
				"set RINE_CONFIG_DIR=%USERPROFILE%\\.config\\rine-ids\\alpha",
			),
		);
		expect(fs.existsSync(link())).toBe(false);
		expect(process.exitCode).toBe(1);
	});
});

describe("rine identity unbind", () => {
	it("removes the link and keeps the identity", async () => {
		const store = makeStoreEntry("alpha");
		fs.symlinkSync(store, link(), "dir");

		await run("unbind");

		expect(fs.existsSync(link())).toBe(false);
		expect(fs.existsSync(store)).toBe(true);
	});

	it("forgets the binding, so a link put back later is not adopted", async () => {
		const store = makeStoreEntry("alpha");
		fs.writeFileSync(join(store, "profiles.json"), "{}");
		await run("bind", "alpha");

		await run("unbind");

		expect(readBoundDirs()).toEqual({});
		fs.symlinkSync(store, link(), "dir");
		expect(resolveConfigDir().source).toBe(ConfigDirSource.Global);
	});

	it("leaves the link in place when the registry cannot be written", async () => {
		const store = makeStoreEntry("alpha");
		fs.symlinkSync(store, link(), "dir");
		vi.spyOn(core, "forgetBoundDir").mockImplementation(() => {
			throw new Error("bound-dirs.json.lock is held by another process; retry when it finishes");
		});

		await run("unbind");

		expect(process.exitCode).toBe(1);
		expect(fs.lstatSync(link()).isSymbolicLink()).toBe(true);
	});

	it("removes a link that loops, with no raw ELOOP", async () => {
		fs.symlinkSync(link(), link());

		await run("unbind");

		expect(process.exitCode).toBeUndefined();
		expect(fs.lstatSync(link(), { throwIfNoEntry: false })).toBeUndefined();
	});

	it("refuses to remove a real directory", async () => {
		fs.mkdirSync(link());
		const printError = vi.spyOn(outputModule, "printError");

		await run("unbind");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("real directory"),
		);
		expect(fs.existsSync(link())).toBe(true);
		expect(process.exitCode).toBe(1);
	});

	it("says there is nothing to unbind", async () => {
		await run("unbind");

		expect(process.exitCode).toBeUndefined();
	});
});
