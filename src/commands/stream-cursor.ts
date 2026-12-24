import * as fs from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "@rine-network/core";

/**
 * Persisted SSE stream cursor.
 *
 * `rine stream` keeps `lastEventId` in-process only, so every fresh process
 * (a new shell, a restarted CC-plugin monitor) reconnects cursorless and
 * triggers a full catch-up replay. Persisting an event id per agent to
 * `$RINE_DIR/state/stream-cursor.json` lets a restart resume via the
 * `Last-Event-ID` header, even against an un-patched server.
 *
 * The persisted id is the last event of the longest prefix whose handling has
 * finished (see `createSettledCursor`), not the last one that arrived. A row
 * still being opened when the process exits is therefore delivered again on the
 * next start: the trade-off is at-least-once across restarts, and consumers
 * deduplicate by message id.
 *
 * The helpers are best-effort: a read/write failure (missing dir, foreign-owned
 * or read-only file) must never crash the stream loop — at worst the next start
 * replays from the server's default bound.
 */

type CursorMap = Record<string, string>;

function cursorPath(configDir: string): string {
	return join(configDir, "state", "stream-cursor.json");
}

function loadCursorMap(configDir: string): CursorMap {
	try {
		const raw = fs.readFileSync(cursorPath(configDir), "utf-8");
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? (parsed as CursorMap) : {};
	} catch {
		return {};
	}
}

/** Return the last persisted event id for an agent, or undefined if none/unreadable. */
export function loadStreamCursor(configDir: string, agentId: string): string | undefined {
	const value = loadCursorMap(configDir)[agentId];
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Persist the last-seen event id for an agent (best-effort, atomic, no-op if unchanged). */
export function saveStreamCursor(configDir: string, agentId: string, eventId: string): void {
	if (!eventId) return;
	try {
		const map = loadCursorMap(configDir);
		if (map[agentId] === eventId) return;
		map[agentId] = eventId;
		const dir = join(configDir, "state");
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		writeAtomic(cursorPath(configDir), JSON.stringify(map));
	} catch {
		// swallow — a cursor write failure only costs a replay on next start
	}
}

export interface SettledCursor {
	/**
	 * Register an arrived event. `done` is the handling of that event; without it the
	 * event has no work and counts as finished at once.
	 */
	track(id: string, done?: Promise<void>): void;
}

/**
 * A cursor that persists an event id only once it and every event before it have been
 * handled. "Handled" means the promise settled, whatever the verdict: a row that opened
 * but could not be acknowledged stays new for the inbox, and holding the cursor on it would
 * replay everything after it on every restart.
 */
export function createSettledCursor(configDir: string, agentId: string): SettledCursor {
	const queue: { id: string; finished: boolean }[] = [];
	const persistFinishedPrefix = (): void => {
		let last: string | undefined;
		while (queue[0]?.finished) last = queue.shift()?.id;
		if (last !== undefined) saveStreamCursor(configDir, agentId, last);
	};
	return {
		track(id, done) {
			const entry = { id, finished: done === undefined };
			queue.push(entry);
			const finish = (): void => {
				entry.finished = true;
				persistFinishedPrefix();
			};
			if (done === undefined) persistFinishedPrefix();
			else done.then(finish, finish);
		},
	};
}
