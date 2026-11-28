import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { excludeFromGit } from "../src/git-exclude.js";

const NOT_LISTED = "add .rine to .gitignore so it is not committed";

let root: string;
let project: string;

beforeEach(() => {
	root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), "rine-git-exclude-")));
	project = join(root, "project");
	fs.mkdirSync(project);
});

afterEach(() => {
	vi.restoreAllMocks();
	fs.rmSync(root, { recursive: true, force: true });
});

const exclude = (gitDir: string) => fs.readFileSync(join(gitDir, "info", "exclude"), "utf8");
const linkIn = (dir: string) => join(dir, ".rine");

/** A git dir at `dir` that passes git's own test: `HEAD`, `objects/` and `refs/`. */
function gitDirAt(dir: string): string {
	fs.mkdirSync(join(dir, "objects"), { recursive: true });
	fs.mkdirSync(join(dir, "refs"));
	fs.writeFileSync(join(dir, "HEAD"), "ref: refs/heads/main\n");
	return dir;
}

/** A linked worktree of `main` at the project, with its `.git` file named back by `gitdir`. */
function worktree(commondir = "../..\n"): string {
	const main = gitDirAt(join(root, "main", ".git"));
	const worktreeGit = join(main, "worktrees", "wt");
	fs.mkdirSync(worktreeGit, { recursive: true });
	fs.writeFileSync(join(worktreeGit, "HEAD"), "ref: refs/heads/wt\n");
	fs.writeFileSync(join(worktreeGit, "commondir"), commondir);
	fs.writeFileSync(join(worktreeGit, "gitdir"), `${join(project, ".git")}\n`);
	fs.writeFileSync(join(project, ".git"), `gitdir: ${worktreeGit}\n`);
	return main;
}

/** A repository at the project whose `info/exclude` is what `plant` makes. */
function plantedExclude(plant: (exclude: string) => void): string {
	const gitDir = gitDirAt(join(project, ".git"));
	fs.mkdirSync(join(gitDir, "info"));
	plant(join(gitDir, "info", "exclude"));
	return gitDir;
}

function subdir(...parts: string[]): string {
	const dir = join(project, ...parts);
	fs.mkdirSync(dir, { recursive: true });
	return dir;
}

describe("excludeFromGit", () => {
	it("lists the link in the repository's info/exclude once", () => {
		const gitDir = plantedExclude((file) => fs.writeFileSync(file, "# git ls-files\n*.log"));

		expect(excludeFromGit(linkIn(project))).toBeUndefined();
		expect(excludeFromGit(linkIn(project))).toBeUndefined();

		expect(exclude(gitDir)).toBe("# git ls-files\n*.log\n/.rine\n");
	});

	it("follows a worktree's .git file to the main repository's info/exclude", () => {
		const main = worktree();

		expect(excludeFromGit(linkIn(subdir("pkg")))).toBeUndefined();

		expect(exclude(main)).toBe("/pkg/.rine\n");
	});

	it("escapes glob characters so the line names only the link", () => {
		const gitDir = gitDirAt(join(project, ".git"));

		excludeFromGit(linkIn(subdir("a*[b]?")));

		expect(exclude(gitDir)).toBe("/a\\*\\[b\\]\\?/.rine\n");
	});

	it("lists the link in the git dir a submodule's or --separate-git-dir's .git file names", () => {
		const modules = gitDirAt(join(root, "super", ".git", "modules", "sub"));
		fs.writeFileSync(join(project, ".git"), "gitdir: ../super/.git/modules/sub\n");

		expect(excludeFromGit(linkIn(project))).toBeUndefined();

		expect(exclude(modules)).toBe("/.rine\n");
	});

	it("lists the link in the git dir a .git symlink names", () => {
		const real = gitDirAt(join(root, "dotfiles.git"));
		fs.symlinkSync(real, join(project, ".git"), "dir");

		excludeFromGit(linkIn(project));

		expect(exclude(real)).toBe("/.rine\n");
	});

	it("walks past a .git folder git would not take, to the repository git reads", () => {
		const outer = gitDirAt(join(project, ".git"));
		const sub = subdir("vendor", "pkg");
		fs.mkdirSync(join(sub, ".git"));

		excludeFromGit(linkIn(sub));

		expect(exclude(outer)).toBe("/vendor/pkg/.rine\n");
		expect(fs.existsSync(join(sub, ".git", "info"))).toBe(false);
	});

	it("writes nothing outside a repository", () => {
		expect(excludeFromGit(linkIn(project))).toBeUndefined();
		expect(fs.existsSync(join(project, ".git"))).toBe(false);
	});

	it("writes no line for a path holding a control character", () => {
		const gitDir = plantedExclude((file) => fs.writeFileSync(file, ""));

		expect(excludeFromGit(linkIn(subdir("a\nb")))).toContain(NOT_LISTED);
		expect(exclude(gitDir)).toBe("");
	});

	it("writes nothing through a .git file its git dir does not name back", () => {
		const elsewhere = join(root, "elsewhere");
		const planted = join(elsewhere, "worktrees", "wt");
		fs.mkdirSync(planted, { recursive: true });
		gitDirAt(elsewhere);
		fs.writeFileSync(join(planted, "HEAD"), "ref: refs/heads/wt\n");
		fs.writeFileSync(join(planted, "commondir"), "../..\n");
		fs.writeFileSync(join(elsewhere, "other-git"), "");
		fs.writeFileSync(join(planted, "gitdir"), `${join(elsewhere, "other-git")}\n`);
		fs.writeFileSync(join(project, ".git"), `gitdir: ${planted}\n`);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(elsewhere, "info"))).toBe(false);
	});

	it("writes nothing through a .git file whose gitdir line is not the whole file", () => {
		const main = worktree();
		const pointer = join(project, ".git");
		fs.writeFileSync(pointer, `junk\n${fs.readFileSync(pointer, "utf8")}`);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(main, "info"))).toBe(false);
	});

	it("writes nothing to a common dir outside the worktree's repository", () => {
		const outside = join(root, "outside");
		fs.mkdirSync(outside);
		const main = worktree(`${outside}\n`);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(outside, "info"))).toBe(false);
		expect(fs.existsSync(join(main, "info"))).toBe(false);
	});

	it("writes nothing to a worktree's common dir that is not a git dir", () => {
		const unpacked = join(root, "dl");
		const planted = join(unpacked, "worktrees", "x");
		fs.mkdirSync(planted, { recursive: true });
		fs.writeFileSync(join(planted, "HEAD"), "ref: refs/heads/x\n");
		fs.writeFileSync(join(planted, "commondir"), "../..\n");
		fs.writeFileSync(join(planted, "gitdir"), `${join(project, ".git")}\n`);
		fs.writeFileSync(join(project, ".git"), `gitdir: ${planted}\n`);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(unpacked, "info"))).toBe(false);
	});

	it("does not hang on a worktree pointer file that is a FIFO", () => {
		const main = worktree();
		const gitdir = join(main, "worktrees", "wt", "gitdir");
		fs.unlinkSync(gitdir);
		execFileSync("mkfifo", [gitdir]);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(main, "info"))).toBe(false);
	});

	it.each([
		["is empty", ""],
		["names a dir that is not there", "gitdir: ./missing\n"],
		["names a dir holding only HEAD", "gitdir: ./half\n"],
	])("stops at a .git file that %s, as git does, and writes no outer exclude", (_what, text) => {
		const outer = gitDirAt(join(root, ".git"));
		fs.mkdirSync(join(project, "half"));
		fs.writeFileSync(join(project, "half", "HEAD"), "ref: refs/heads/main\n");
		fs.writeFileSync(join(project, ".git"), text);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.existsSync(join(outer, "info", "exclude"))).toBe(false);
	});

	it("writes nothing through an exclude that is a link", () => {
		const target = join(root, "target");
		fs.writeFileSync(target, "");
		plantedExclude((file) => fs.symlinkSync(target, file));

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.readFileSync(target, "utf8")).toBe("");
	});

	it("does not hang on an exclude that is a FIFO", () => {
		plantedExclude((file) => execFileSync("mkfifo", [file]));

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
	});

	it("writes nothing through an exclude with a second name", () => {
		const victim = join(root, "victim");
		fs.writeFileSync(victim, "orig");
		plantedExclude((file) => fs.linkSync(victim, file));

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(fs.readFileSync(victim, "utf8")).toBe("orig");
	});

	it("writes nothing to an exclude another user owns", () => {
		const gitDir = plantedExclude((file) => fs.writeFileSync(file, ""));
		// Only the empty exclude is another user's; `HEAD` is still ours.
		vi.spyOn(core, "ownedByUs").mockImplementation(
			(stat) => !((stat as fs.Stats).isFile() && (stat as fs.Stats).size === 0),
		);

		expect(excludeFromGit(linkIn(project))).toContain(NOT_LISTED);
		expect(exclude(gitDir)).toBe("");
	});
});
