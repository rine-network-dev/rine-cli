import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { configDir, decrypt } = vi.hoisted(() => ({
	configDir: { value: "" },
	// Opening a row waits on this: the row has not settled until the test releases it.
	decrypt: { release: () => {}, open: vi.fn() },
}));

vi.mock("eventsource-client", () => ({ createEventSource: vi.fn() }));

vi.mock("@rine-network/core", async (importOriginal) => ({
	...((await importOriginal()) as Record<string, unknown>),
	resolveConfigDir: vi.fn(() => configDir.value),
	resolveApiUrl: vi.fn(() => "http://localhost:7001"),
	actingRoster: vi.fn(async () => [{ id: "agent-1", name: "bot" }]),
	resolveAgent: vi.fn(async () => ({ agentId: "agent-1" })),
	jitteredRefreshMargin: vi.fn(() => 60),
	agentKeysExist: vi.fn(() => true),
	decryptMessage: decrypt.open,
}));

vi.mock("../src/action.js", () => ({
	createClient: vi.fn(async () => ({
		client: { get: vi.fn(), post: vi.fn(), markDelivered: vi.fn(), localAgent: () => undefined },
		profileName: "default",
		dir: { path: configDir.value, shown: configDir.value },
		dirs: { configDir: configDir.value, ownerDir: "/fake/owner" },
		auth: undefined,
		tokenFor: () => async () => "fake-token",
	})),
}));

import { Command } from "commander";
import { createEventSource } from "eventsource-client";
import { registerStream } from "../src/commands/stream.js";
import { loadStreamCursor } from "../src/commands/stream-cursor.js";

const tick = async (): Promise<void> => {
	for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
};

const cleartextRow = (id: string) => ({
	event: "message",
	id,
	data: JSON.stringify({
		id,
		from_agent_id: "agent-2",
		type: "rine.v1.dm",
		encryption_version: "hpke-hybrid-v2",
		encrypted_payload: "AwQF",
		created_at: "2026-10-01T12:00:00Z",
	}),
});

describe("rine stream cursor wiring", () => {
	let stop: (() => void)[];

	beforeEach(() => {
		configDir.value = fs.mkdtempSync(join(tmpdir(), "rine-stream-cursor-"));
		stop = [];
		const capture = (event: string, listener: () => void) => {
			if (event === "SIGINT" || event === "SIGTERM") stop.push(listener);
			return process;
		};
		vi.spyOn(process, "on").mockImplementation(capture as typeof process.on);
		vi.spyOn(process, "once").mockImplementation(capture as typeof process.once);
		vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
		vi.spyOn(console, "log").mockImplementation(() => {});
		decrypt.open.mockReset();
		decrypt.open.mockImplementation(
			() =>
				new Promise((resolve) => {
					decrypt.release = () =>
						resolve({ plaintext: "hi", senderKid: "agent-2:sig", verified: true, verificationStatus: "verified" });
				}),
		);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		fs.rmSync(configDir.value, { recursive: true, force: true });
		process.exitCode = undefined;
	});

	it("test_stream_when_row_settle_pending_then_persisted_cursor_waits_for_it", async () => {
		let deliver: ((frame: ReturnType<typeof cleartextRow>) => void) | undefined;
		vi.mocked(createEventSource).mockImplementationOnce(((opts: any) => {
			deliver = opts.onMessage;
			return { close: vi.fn() };
		}) as any);

		const run = new Command()
			.option("--json")
			.option("--profile <name>")
			.option("--as <handle>");
		registerStream(run);
		const finished = run.parseAsync(["node", "rine", "stream"]);
		await vi.waitFor(() => expect(deliver).toBeDefined());

		deliver?.(cleartextRow("row-1"));
		await tick();

		expect(decrypt.open).toHaveBeenCalledTimes(1);
		expect(loadStreamCursor(configDir.value, "agent-1")).toBeUndefined();

		decrypt.release();
		await tick();

		expect(loadStreamCursor(configDir.value, "agent-1")).toBe("row-1");

		for (const listener of stop) listener();
		await finished;
	});
});
