import * as fs from "node:fs";
import { join } from "node:path";
import * as core from "@rine-network/core";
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

const link = () => join(sandbox.project, ".rine");

function makeStoreEntry(name: string): string {
	const dir = join(sandbox.home, ".config", "rine-ids", name);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	writeIdentityMarkers(dir, {});
	return dir;
}

/** A project `.rine` that `rine identity new --here` made: a link to a project entry of its own. */
function hereProject(): void {
	fs.symlinkSync(makeStoreEntry("project.own"), link(), "dir");
}

describe("a project's own identity", () => {
	it("is left as it is by unbind, which says it is a link to the project's own identity", async () => {
		hereProject();
		const printError = vi.spyOn(outputModule, "printError");

		await run("unbind");

		expect(printError).toHaveBeenCalledWith(
			`${link()} links to this project's own identity, not a link to a named one. It is left as it is.`,
		);
		expect(fs.lstatSync(link()).isSymbolicLink()).toBe(true);
		expect(process.exitCode).toBe(1);
	});

	it("is not replaced by bind, which says it is a link to the project's own identity", async () => {
		hereProject();
		makeStoreEntry("alpha");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			`${link()} links to this project's own identity. Move it away if you want to bind 'alpha' here.`,
		);
		expect(process.exitCode).toBe(1);
	});

	it.each([
		["loops", () => fs.symlinkSync(link(), link()), ".rine"],
		["dangles", () => fs.symlinkSync(join(sandbox.root, "gone"), link()), "gone"],
	])("is not what a .rine that %s holds: bind says to unbind first", async (_what, plant, other) => {
		plant();
		makeStoreEntry("alpha");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "alpha");

		expect(printError).toHaveBeenCalledWith(
			`${link()} already uses the identity '${other}' (agent unknown agent). Run \`rine identity unbind\` here, then \`rine identity bind alpha\`.`,
		);
		expect(process.exitCode).toBe(1);
	});

	it("is still left as it is when the registry is gone", async () => {
		hereProject();
		fs.rmSync(core.boundDirsPath(), { force: true });

		await run("unbind");

		expect(fs.lstatSync(link()).isSymbolicLink()).toBe(true);
		expect(process.exitCode).toBe(1);
	});

	it("is still left as it is when its link spells the home dir another way", async () => {
		const alias = join(sandbox.root, "home-alias");
		fs.symlinkSync(sandbox.home, alias, "dir");
		makeStoreEntry("project.own");
		fs.symlinkSync(join(alias, ".config", "rine-ids", "project.own"), link(), "dir");

		await run("unbind");

		expect(fs.lstatSync(link()).isSymbolicLink()).toBe(true);
		expect(process.exitCode).toBe(1);
	});

	it("cannot be bound by its name from another project: the name is not one a slug can hold", async () => {
		makeStoreEntry("project.own");
		const printError = vi.spyOn(outputModule, "printError");

		await run("bind", "project.own");

		expect(printError).toHaveBeenCalledWith(
			expect.stringContaining("Invalid name"),
		);
		expect(fs.existsSync(link())).toBe(false);
	});
});

describe("binding inside a git repository", () => {
	it("lists the link in the repository's info/exclude once", async () => {
		const gitDir = join(sandbox.project, ".git");
		fs.mkdirSync(join(gitDir, "objects"), { recursive: true });
		fs.mkdirSync(join(gitDir, "refs"));
		fs.writeFileSync(join(gitDir, "HEAD"), "ref: refs/heads/main\n");
		makeStoreEntry("alpha");

		await run("bind", "alpha");
		await run("unbind");
		await run("bind", "alpha");

		expect(fs.readFileSync(join(gitDir, "info", "exclude"), "utf8")).toBe("/.rine\n");
	});
});
