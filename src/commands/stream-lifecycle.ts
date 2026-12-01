import type { GlobalOpts } from "../types.js";

/** The `--json` line format, for `stream --help`. */
export const STREAM_JSON_HELP = `
With --json, stdout is one JSON object per line:
  {"event":"message","id":"<event id>","data":"<message row as a JSON string>"}
  {"event":"heartbeat","id":...,"data":"..."}   (left out with --monitor)
  {"event":"lifecycle","data":{"state":"connecting|connected|reconnecting|stopped", ...}}
The message row is inside "data" and is a string: parse it a second time to read
its "id", "type", "sender_handle" and "created_at". With --monitor, lifecycle
lines go to stderr and stdout carries message lines only.`;

/** One lifecycle event, on stdout (JSON mode) or stderr (`--monitor`, so stdout stays messages only). */
export function emitLifecycle(
	gOpts: GlobalOpts,
	monitor: boolean | undefined,
	data: Record<string, unknown>,
): void {
	if (gOpts.json) {
		const line = JSON.stringify({ event: "lifecycle", data });
		if (monitor) {
			process.stderr.write(`${line}\n`);
		} else {
			console.log(line);
		}
	}
}
