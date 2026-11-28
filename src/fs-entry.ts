import * as fs from "node:fs";
import { leadsNowhere } from "@rine-network/core";

/** What is at `path` itself (a link is not followed), or undefined when nothing is. */
export function entryAt(path: string): fs.Stats | undefined {
	return fs.lstatSync(path, { throwIfNoEntry: false });
}

/** Where the link `link` leads, or undefined when it leads nowhere (dangling, looping, or through a non-folder). */
export function linkTarget(link: string): string | undefined {
	try {
		return fs.realpathSync(link);
	} catch (error) {
		if (leadsNowhere(error)) return undefined;
		throw error;
	}
}
