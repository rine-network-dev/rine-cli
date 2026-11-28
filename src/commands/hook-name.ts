// The one refusal every hook command prints for a hook name the server would not accept.

import { invalidHookNameMessage } from "@rine-network/core";
import { printError } from "../output.js";

/**
 * Print `Invalid hook name '<name>': <problem>.` and set exit code 2 when
 * `problem` is a reason (the result of `hookNameError` or `hookNamePatternError`).
 * Returns true when the command must stop.
 */
export function refuseHookName(name: string, problem: string | null): boolean {
	if (problem === null) return false;
	printError(invalidHookNameMessage(name, problem));
	process.exitCode = 2;
	return true;
}
