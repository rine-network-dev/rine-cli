// Finding the git dir a work tree reads `info/exclude` from, without running git: git runs
// code named by a tree's own config, so the discovery is a plain file read. The tree
// chooses what its `.git` holds, so only a git dir that passes git's own test is taken
// (a linked worktree's also names its `.git` file back), and only a regular file this
// user owns with one name, opened without following a link or blocking.
import * as fs from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { ownedByUs } from "@rine-network/core";
import { entryAt } from "./fs-entry.js";

/** The longest `.git`, `gitdir` or `commondir` file read: each names one path. */
const MAX_GIT_FILE_BYTES = 4096;
const OPEN_FLAGS = fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK;

/**
 * Open `path` without following a link or blocking on a FIFO; anything but a
 * regular file this user owns, with no second name, throws.
 */
export function openOwnedFile(path: string, flags: number, mode?: number): number {
	const fd = fs.openSync(path, flags | OPEN_FLAGS, mode);
	const stat = fs.fstatSync(fd);
	if (stat.isFile() && ownedByUs(stat) && stat.nlink === 1) return fd;
	fs.closeSync(fd);
	throw new Error(`${path} is not a plain file of yours`);
}

/** A small git pointer file's text. */
function readPointer(path: string): string {
	const fd = openOwnedFile(path, fs.constants.O_RDONLY);
	try {
		if (fs.fstatSync(fd).size > MAX_GIT_FILE_BYTES) throw new Error(`${path} is too large`);
		return fs.readFileSync(fd, "utf8").trim();
	} finally {
		fs.closeSync(fd);
	}
}

/** `path` with every symlink resolved; undefined when nothing (readable) is there. */
function realOrUndefined(path: string): string | undefined {
	try {
		return fs.realpathSync(path);
	} catch {
		return undefined;
	}
}

/** Whether `path` is what `isKind` asks and this user's; false when nothing (readable) is there. */
function ownedEntry(path: string, isKind: (stat: fs.Stats) => boolean): boolean {
	try {
		const stat = fs.statSync(path);
		return isKind(stat) && ownedByUs(stat);
	} catch {
		return false;
	}
}

/**
 * git's own test of a git dir (`is_git_directory`): a `HEAD` file in `gitDir`
 * and `objects/` and `refs/` in its common dir `common`, all this user's.
 */
function passesGitTest(gitDir: string, common: string): boolean {
	return (
		ownedEntry(gitDir, (s) => s.isDirectory()) &&
		ownedEntry(join(gitDir, "HEAD"), (s) => s.isFile()) &&
		ownedEntry(join(common, "objects"), (s) => s.isDirectory()) &&
		ownedEntry(join(common, "refs"), (s) => s.isDirectory())
	);
}

/** The git dir a `.git` file's `gitdir:` line names, realpath'd; undefined when it names none that exists. */
function namedGitDir(dotGit: string): string | undefined {
	const named = /^gitdir: (.+)$/.exec(readPointer(dotGit))?.[1];
	return named === undefined ? undefined : realOrUndefined(resolve(dirname(dotGit), named.trim()));
}

/**
 * The main repository's git dir for a linked worktree's git dir `gitDir`, with
 * git's checks: `gitDir` is `<common>/worktrees/<n>`, its `gitdir` names the
 * `.git` file back, its `commondir` names `<common>`, and `<common>` passes git's
 * own test. Anything else throws.
 */
function worktreeCommonDir(dotGit: string, gitDir: string): string {
	const common = dirname(dirname(gitDir));
	const backlink = resolve(gitDir, readPointer(join(gitDir, "gitdir")));
	if (basename(dirname(gitDir)) !== "worktrees" || fs.realpathSync(backlink) !== fs.realpathSync(dotGit)) {
		throw new Error(`${dotGit} is not a worktree its git dir names back`);
	}
	const named = fs.realpathSync(resolve(gitDir, readPointer(join(gitDir, "commondir"))));
	if (named !== common || !passesGitTest(common, common)) {
		throw new Error(`${gitDir} names a common dir that is not its repository's`);
	}
	return common;
}

/** {@link commonDirOf} for the git dir `gitDir` the `.git` at `dotGit` resolved to. */
function provenCommonDir(dotGit: string, stat: fs.Stats, gitDir: string): string | undefined {
	if (entryAt(join(gitDir, "commondir")) === undefined) {
		return passesGitTest(gitDir, gitDir) ? gitDir : undefined;
	}
	if (!stat.isFile() || !ownedEntry(join(gitDir, "HEAD"), (s) => s.isFile())) return undefined;
	return worktreeCommonDir(dotGit, gitDir);
}

/**
 * The git dir git reads `info/exclude` from for the `.git` at `dotGit`: a `.git`
 * dir, or the dir a `.git` symlink or `.git` file names, when it passes git's own
 * test (a linked worktree's through its common dir); undefined when git would
 * walk past it. A `.git` file git would not take throws, since git stops there.
 */
function commonDirOf(dotGit: string, stat: fs.Stats): string | undefined {
	let gitDir: string | undefined;
	if (stat.isFile()) gitDir = namedGitDir(dotGit);
	else if (stat.isDirectory() || stat.isSymbolicLink()) gitDir = realOrUndefined(dotGit);
	const common = gitDir === undefined ? undefined : provenCommonDir(dotGit, stat, gitDir);
	if (common === undefined && stat.isFile()) throw new Error(`${dotGit} names no git dir git would take`);
	return common;
}

/**
 * The work tree root holding `dir` and the git dir git reads `info/exclude`
 * from; undefined outside a repository. A `.git` folder or link git would not
 * take is walked past, as git walks past it; a `.git` file it would not take
 * stops the walk with an error, as it stops git.
 */
export function repositoryOf(dir: string): { root: string; common: string } | undefined {
	for (let at = dir; ; at = dirname(at)) {
		const dotGit = join(at, ".git");
		const stat = entryAt(dotGit);
		const common = stat === undefined ? undefined : commonDirOf(dotGit, stat);
		if (common !== undefined) return { root: at, common };
		if (dirname(at) === at) return undefined;
	}
}
