// Keeping a project's `.rine` link out of git: the link is listed in its repository's
// `info/exclude`. A plain file write with no git process, because git runs code that a
// tree's own config names; the repository is found by `git-repository.ts`.
import * as fs from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { formatError, ownedByUs } from "@rine-network/core";
import { entryAt } from "./fs-entry.js";
import { openOwnedFile, repositoryOf } from "./git-repository.js";

/** What git reads as a pattern in an exclude line, escaped so the line names only the link. */
const GLOB = /[\\[\]*?]/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
const CONTROL = /[\u0000-\u001f\u007f]/;

/** The repository's `info/exclude`, opened for appending (made when missing), inside a real `info` dir of yours. */
function openExclude(common: string): number {
	const info = join(common, "info");
	const stat = entryAt(info);
	if (stat === undefined) fs.mkdirSync(info, { mode: 0o755 });
	else if (!stat.isDirectory() || !ownedByUs(stat)) throw new Error(`${info} is not a folder of yours`);
	const path = join(info, "exclude");
	const append = fs.constants.O_RDWR | fs.constants.O_APPEND;
	try {
		return openOwnedFile(path, append);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		return openOwnedFile(path, append | fs.constants.O_CREAT | fs.constants.O_EXCL, 0o644);
	}
}

/**
 * List the project link `link` in its repository's `info/exclude`. Nothing is
 * done outside a repository; returns what to tell the user when it could not be
 * listed (the link stays either way).
 */
export function excludeFromGit(link: string): string | undefined {
	try {
		const project = fs.realpathSync(dirname(link));
		const repo = repositoryOf(project);
		if (repo === undefined) return undefined;
		const path = relative(repo.root, join(project, basename(link))).split(sep).join("/");
		if (CONTROL.test(path)) throw new Error("its path holds a control character");
		const line = `/${path.replace(GLOB, "\\$&")}`;
		const fd = openExclude(repo.common);
		try {
			const now = fs.readFileSync(fd, "utf8");
			if (now.split("\n").includes(line)) return undefined;
			fs.writeSync(fd, `${now === "" || now.endsWith("\n") ? "" : "\n"}${line}\n`);
		} finally {
			fs.closeSync(fd);
		}
		return undefined;
	} catch (error) {
		return `rine: could not list ${link} in the repository's info/exclude (${formatError(error)}); add .rine to .gitignore so it is not committed.`;
	}
}
