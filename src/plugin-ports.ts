import {
	lstat,
	mkdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { connect } from "node:net";
import { dirname } from "node:path";
import type { Ports } from "./plugin-state/types.js";

const DAEMON_ANSWER_MS = 250;
const OWNER_RWX = 0o700;
const OWNER_RW = 0o600;

const isMissing = (err: unknown): boolean =>
	(err as NodeJS.ErrnoException).code === "ENOENT";

/** The plugin state files' ports on the real file system and clock, as the plugin's hooks see them. */
export const nodePorts: Ports = {
	fs: {
		read: async (path) => {
			try {
				return await readFile(path, "utf8");
			} catch (err) {
				if (isMissing(err)) return undefined;
				throw err;
			}
		},
		// Sealed prefs and leases hold the person's choices: private to the owner, and replaced whole so a reader never sees half a file.
		write: async (path, text) => {
			await mkdir(dirname(path), { recursive: true, mode: OWNER_RWX });
			const staged = `${path}.${process.pid}.tmp`;
			try {
				await writeFile(staged, text, { mode: OWNER_RW });
				await rename(staged, path);
			} catch (err) {
				await rm(staged, { force: true });
				throw err;
			}
		},
		exists: async (path) => {
			try {
				await stat(path);
				return true;
			} catch (err) {
				if (isMissing(err)) return false;
				throw err;
			}
		},
		rename: async (from, to) => {
			await mkdir(dirname(to), { recursive: true });
			await rename(from, to);
		},
	},
	clock: {
		now: async () => Date.now(),
		sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
	},
	random: Math.random,
};

/** Whether something listens on the Unix socket: a connect that is accepted within a moment. Sends nothing. */
function answers(socketPath: string): Promise<boolean> {
	return new Promise((done) => {
		const socket = connect(socketPath);
		const settle = (isUp: boolean): void => {
			socket.destroy();
			done(isUp);
		};
		socket.setTimeout(DAEMON_ANSWER_MS, () => settle(false));
		socket.once("connect", () => settle(true));
		socket.once("error", () => settle(false));
	});
}

/** Why a path cannot be the daemon's: a folder or socket another user owns, or a folder they can enter. Null when absent or ours alone. */
async function untrusted(path: string, isFolder: boolean): Promise<string | null> {
	const found = await lstat(path).catch(() => undefined);
	if (found === undefined) return null;
	const what = isFolder ? "socket folder" : "socket";
	if (found.isSymbolicLink()) return `the ${what} is a symbolic link`;
	if (found.uid !== process.getuid?.()) return `the ${what} belongs to another user`;
	return isFolder && (found.mode & 0o077) !== 0
		? "the socket folder can be entered by other users"
		: null;
}

/** Whether the daemon answers, with the reason when its folder or socket is not ours (then nothing is asked of it: it may not be ours). */
export type DaemonState = { running: boolean; note: string | null };

export async function daemonState(socketPath: string): Promise<DaemonState> {
	const note =
		(await untrusted(dirname(socketPath), true)) ??
		(await untrusted(socketPath, false));
	return note === null
		? { running: await answers(socketPath), note: null }
		: { running: false, note };
}
