import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { promptConfirm } from "../src/prompt.js";

const realStdin = Object.getOwnPropertyDescriptor(process, "stdin");

function feed(data: string | null, isTTY: boolean): void {
	const stdin = Object.assign(new PassThrough(), { isTTY });
	Object.defineProperty(process, "stdin", { value: stdin, configurable: true });
	setImmediate(() => (data === null ? stdin.end() : stdin.end(data)));
}

function quiet() {
	vi.spyOn(process.stdout, "write").mockReturnValue(true);
	return vi.spyOn(process.stderr, "write").mockReturnValue(true);
}

describe("promptConfirm", () => {
	afterEach(() => {
		if (realStdin) Object.defineProperty(process, "stdin", realStdin);
		vi.restoreAllMocks();
	});

	it("returns true for a piped y and hints that stdin is not a terminal", async () => {
		const err = quiet();
		feed("y\n", false);
		expect(await promptConfirm("Allow?")).toBe(true);
		expect(err).toHaveBeenCalledWith(expect.stringContaining("not a terminal"));
	});

	it("returns false for a piped n", async () => {
		quiet();
		feed("n\n", false);
		expect(await promptConfirm("Allow?")).toBe(false);
	});

	it("returns false and says so when stdin closes without an answer", async () => {
		const err = quiet();
		feed(null, false);
		expect(await promptConfirm("Allow?")).toBe(false);
		expect(err).toHaveBeenCalledWith(expect.stringContaining("no answer (not a terminal)"));
		expect(err).toHaveBeenCalledWith(expect.stringContaining("ask the user to run the command"));
		for (const [line] of err.mock.calls) expect(String(line)).not.toMatch(/--yes|pipe/);
	});

	it("prints no hint on a terminal", async () => {
		const err = quiet();
		feed("y\n", true);
		expect(await promptConfirm("Allow?")).toBe(true);
		expect(err).not.toHaveBeenCalled();
	});
});
