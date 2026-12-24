import * as fs from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import * as core from "@rine-network/core";
import { seedAgentRuntime } from "@rine-network/core/testing";
import { Command } from "commander";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerPlugin } from "../src/commands/plugin.js";
import { nodePorts } from "../src/plugin-ports.js";
import { writeSealed } from "../src/plugin-state/envelope.js";
import {
	isMuted,
	legacyPausePath,
	readPrefs,
	updatePrefs,
} from "../src/plugin-state/prefs.js";
import {
	agentStatePath,
	daemonSocketPath,
	dirStatePath,
	SOCKET_PATH_MAX,
	stateDir,
} from "../src/plugin-state/refs.js";
import {
	makeProgram,
	printedJson,
	sandbox,
	useSandbox,
} from "./identity-sandbox.js";

const AGENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_AGENT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const HANDLE = "bot@acme.rine.network";
const HOUR_MS = 3_600_000;

useSandbox();

afterEach(() => {
	vi.useRealTimers();
});

/** The project's rine dir, with the agent a plugin session would act as; `RINE_CONFIG_DIR` points the command at it. */
function seedDir(): string {
	const dir = join(sandbox.project, ".rine");
	fs.mkdirSync(dir, { recursive: true });
	seedAgentRuntime(dir, AGENT_ID);
	core.writeIdentityFile(dir, {
		home: fs.realpathSync(dir),
		handle: HANDLE,
		created_at: "2026-01-01T00:00:00Z",
	});
	vi.stubEnv("RINE_CONFIG_DIR", dir);
	return dir;
}

async function run(args: string[], globalOpts: Record<string, unknown> = {}) {
	await makeProgram(registerPlugin, globalOpts).parseAsync([
		"node",
		"rine",
		"plugin",
		...args,
	]);
}

/** The status table as the person reads it. */
async function statusText() {
	const log = vi.spyOn(console, "log");
	await run(["status"]);
	return log.mock.calls.map((call) => String(call[0])).join("\n");
}

/** A live lease for `agentId`, as a plugin session of that agent writes it. */
function seedLease(dir: string, agentId: string, sessionId: string) {
	return writeSealed(nodePorts, agentStatePath(dir, agentId, "lease"), {
		nonce: "n",
		agentId,
		sessionId,
		cwd: sandbox.project,
		heartbeatAt: Date.now() - 2000,
		releasedAt: null,
		wakes: [],
	});
}

async function statusJson() {
	const log = vi.spyOn(console, "log");
	await run(["status"], { json: true });
	return printedJson(log);
}

describe("rine plugin mute and unmute", () => {
	it("test_plugin_mute_writesSealedPrefs_ccReadsMuted", async () => {
		const dir = seedDir();
		const before = Date.now();
		await run(["mute", "8h"]);
		const prefs = await readPrefs(nodePorts, dir);
		expect(prefs.isMuteExplicit).toBe(true);
		expect(prefs.mutedUntil).toBeGreaterThanOrEqual(before + 8 * HOUR_MS);
		expect(isMuted(prefs, Date.now(), false)).toBe(true);
		expect(fs.readFileSync(dirStatePath(dir, "prefs"), "utf8")).toMatch(
			/^[0-9a-f]{64}\n\{/,
		);
	});

	it("test_plugin_mute_noSpec_mutesForAnHour", async () => {
		const dir = seedDir();
		const before = Date.now();
		await run(["mute"]);
		const { mutedUntil } = await readPrefs(nodePorts, dir);
		expect(mutedUntil).toBeGreaterThanOrEqual(before + HOUR_MS);
		expect(mutedUntil).toBeLessThanOrEqual(Date.now() + HOUR_MS);
	});

	it("test_plugin_mute_forever_staysMuted", async () => {
		const dir = seedDir();
		await run(["mute", "forever"]);
		const prefs = await readPrefs(nodePorts, dir);
		expect(prefs.mutedUntil).toBe("forever");
		expect(isMuted(prefs, Date.now() + 1000 * HOUR_MS, false)).toBe(true);
	});

	it("test_plugin_unmute_clearsMuteAndKeepsOtherPrefs", async () => {
		const dir = seedDir();
		await updatePrefs(nodePorts, dir, (prefs) => ({
			...prefs,
			isPreview: true,
			isMotion: false,
		}));
		await run(["mute", "forever"]);
		await run(["unmute"]);
		const prefs = await readPrefs(nodePorts, dir);
		expect(prefs).toMatchObject({
			mutedUntil: null,
			isMuteExplicit: true,
			isPreview: true,
			isMotion: false,
		});
		expect(isMuted(prefs, Date.now(), true)).toBe(false);
	});

	it("test_plugin_mute_json_printsOk", async () => {
		seedDir();
		const log = vi.spyOn(console, "log");
		await run(["mute", "1h"], { json: true });
		expect(printedJson(log)).toEqual({ ok: true });
	});

	it("test_plugin_mute_unknownSpec_isRefused", async () => {
		const dir = seedDir();
		const program = new Command().exitOverride();
		program.option("--json");
		registerPlugin(program);
		await expect(
			program.parseAsync(["node", "rine", "plugin", "mute", "weekly"]),
		).rejects.toThrow(/Allowed choices are 1h, 8h, off-hours, forever/);
		expect(fs.existsSync(dirStatePath(dir, "prefs"))).toBe(false);
	});

	it("test_plugin_mute_writesPrivateFilesWithoutLeftovers", async () => {
		const dir = seedDir();
		await run(["mute"]);
		const state = stateDir(dir);
		expect(fs.statSync(state).mode & 0o777).toBe(0o700);
		expect(fs.statSync(dirStatePath(dir, "prefs")).mode & 0o777).toBe(0o600);
		expect(fs.readdirSync(state)).toEqual(["prefs.json"]);
	});

	it.each([
		["afterEightAm", new Date(2026, 5, 10, 10, 30), new Date(2026, 5, 11, 8)],
		["beforeEightAm", new Date(2026, 5, 10, 5, 15), new Date(2026, 5, 10, 8)],
	])(
		"test_plugin_muteOffHours_%s_endsAtTheNextEightAm",
		async (_, now, end) => {
			const dir = seedDir();
			vi.useFakeTimers({ toFake: ["Date"] });
			vi.setSystemTime(now);
			await run(["mute", "off-hours"]);
			expect((await readPrefs(nodePorts, dir)).mutedUntil).toBe(end.getTime());
		},
	);

	it("test_plugin_mute_stateDirUnwritable_failsWithExitCode", async () => {
		const dir = seedDir();
		fs.writeFileSync(join(dir, "state"), "in the way");
		await run(["mute"]);
		expect(process.exitCode).toBe(1);
	});
});

describe("rine plugin status", () => {
	it("test_plugin_status_freshDir_readsUnmutedNoOwnerNoDaemon", async () => {
		seedDir();
		expect(await statusJson()).toEqual({
			handle: HANDLE,
			muted: false,
			muted_until: null,
			owner_sessions: [],
			daemon_running: false,
			daemon_note: null,
		});
	});

	it("test_plugin_status_afterMute_showsDeadline", async () => {
		seedDir();
		await run(["mute", "forever"]);
		expect(await statusJson()).toMatchObject({
			muted: true,
			muted_until: "forever",
		});
	});

	it("test_plugin_status_freshLease_namesOwnerSession", async () => {
		const dir = seedDir();
		await seedLease(dir, AGENT_ID, "sess-1");
		const status = await statusJson();
		expect(status.owner_sessions).toEqual([
			expect.objectContaining({
				agent_id: AGENT_ID,
				session_id: "sess-1",
				cwd: sandbox.project,
			}),
		]);
	});

	it("test_plugin_status_twoAgentsStreaming_listsBothSessions", async () => {
		const dir = seedDir();
		await seedLease(dir, AGENT_ID, "sess-1");
		await seedLease(dir, OTHER_AGENT_ID, "sess-2");
		const { owner_sessions: owners } = (await statusJson()) as {
			owner_sessions: { session_id: string }[];
		};
		expect(owners.map((o) => o.session_id).sort()).toEqual([
			"sess-1",
			"sess-2",
		]);
	});

	it("test_plugin_status_leaseOfNonDefaultAgentOnly_stillNamesOwner", async () => {
		const dir = seedDir();
		await seedLease(dir, OTHER_AGENT_ID, "sess-2");
		expect((await statusJson()).owner_sessions).toEqual([
			expect.objectContaining({ agent_id: OTHER_AGENT_ID }),
		]);
	});

	it("test_plugin_status_staleOrReleasedLease_hasNoOwner", async () => {
		const dir = seedDir();
		const path = agentStatePath(dir, AGENT_ID, "lease");
		const lease = {
			nonce: "n",
			agentId: AGENT_ID,
			sessionId: "sess-1",
			cwd: sandbox.project,
			wakes: [],
		};
		await writeSealed(nodePorts, path, {
			...lease,
			heartbeatAt: Date.now() - HOUR_MS,
			releasedAt: null,
		});
		expect((await statusJson()).owner_sessions).toEqual([]);
		await writeSealed(nodePorts, path, {
			...lease,
			heartbeatAt: Date.now(),
			releasedAt: Date.now(),
		});
		expect((await statusJson()).owner_sessions).toEqual([]);
	});

	/** Listens where the plugin's daemon would for `dir`, with `XDG_RUNTIME_DIR` in the sandbox; answers the socket path. */
	async function listenAsDaemon(dir: string, run: () => Promise<void>): Promise<string> {
		const runtimeDir = join(sandbox.home, "run");
		fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
		vi.stubEnv("XDG_RUNTIME_DIR", runtimeDir);
		const socket = await daemonSocketPath(
			async (path) => fs.realpathSync(path),
			dir,
			{ runtimeDir, tmpDir: "/tmp", uid: process.getuid?.() ?? null },
		);
		fs.mkdirSync(join(socket, ".."), { recursive: true, mode: 0o700 });
		const server = createServer();
		await new Promise<void>((done) => server.listen(socket, done));
		try {
			await run();
		} finally {
			await new Promise((done) => server.close(done));
		}
		return socket;
	}

	it("test_plugin_status_daemonSocketListening_readsRunning", async () => {
		const dir = seedDir();
		await listenAsDaemon(dir, async () => {
			expect((await statusJson()).daemon_running).toBe(true);
		});
		expect((await statusJson()).daemon_running).toBe(false);
	});

	it("test_plugin_status_socketFolderOpenToOthers_notRunningWithReason", async () => {
		const dir = seedDir();
		await listenAsDaemon(dir, async () => {
			const socketDir = join(
				await daemonSocketPath(async (path) => fs.realpathSync(path), dir, {
					runtimeDir: join(sandbox.home, "run"),
					tmpDir: "/tmp",
					uid: process.getuid?.() ?? null,
				}),
				"..",
			);
			fs.chmodSync(socketDir, 0o755);
			expect(await statusJson()).toMatchObject({
				daemon_running: false,
				daemon_note: "the socket folder can be entered by other users",
			});
			fs.chmodSync(socketDir, 0o700);
			expect(await statusJson()).toMatchObject({
				daemon_running: true,
				daemon_note: null,
			});
		});
	});

	it("test_plugin_status_socketFolderIsALink_notRunningWithReason", async () => {
		seedDir();
		const runtimeDir = join(sandbox.home, "run");
		fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });
		vi.stubEnv("XDG_RUNTIME_DIR", runtimeDir);
		const elsewhere = join(sandbox.home, "elsewhere");
		fs.mkdirSync(elsewhere, { mode: 0o700 });
		fs.symlinkSync(elsewhere, join(runtimeDir, "rine-codex"));
		expect(await statusJson()).toMatchObject({
			daemon_running: false,
			daemon_note: "the socket folder is a symbolic link",
		});
	});

	it("test_plugin_status_deepProjectDir_socketStaysUnderLimit", async () => {
		const deep = join(sandbox.project, ...Array(12).fill("a-rather-long-folder-name"), ".rine");
		fs.mkdirSync(deep, { recursive: true });
		seedAgentRuntime(deep, AGENT_ID);
		vi.stubEnv("RINE_CONFIG_DIR", deep);
		expect(`${deep}/state/cc/codex/daemon.sock`.length).toBeGreaterThan(104);
		const socket = await listenAsDaemon(deep, async () => {
			expect((await statusJson()).daemon_running).toBe(true);
		});
		expect(socket.length).toBeLessThanOrEqual(SOCKET_PATH_MAX);
	});

	it("test_daemonSocketPath_longPlace_fallsBackToTmp", async () => {
		const socket = await daemonSocketPath(async () => undefined, "/x/.rine", {
			runtimeDir: `/${"r".repeat(120)}`,
			tmpDir: "/tmp",
			uid: 1000,
		});
		expect(socket).toMatch(/^\/tmp\/rine-codex-1000\/[0-9a-f]{24}\.sock$/);
	});

	it("test_plugin_status_human_printsTheFacts", async () => {
		seedDir();
		const text = await statusText();
		expect(text).toContain(HANDLE);
		expect(text).toContain("not running");
	});

	it("test_plugin_status_human_mutedForever_saysUntilYouUnmute", async () => {
		seedDir();
		await run(["mute", "forever"]);
		expect(await statusText()).toContain("yes, until you unmute");
	});

	it("test_plugin_status_human_timedMute_showsTheDeadline", async () => {
		seedDir();
		await run(["mute", "8h"]);
		const text = await statusText();
		expect(text).toMatch(/yes, until /);
		expect(text).not.toContain("1970");
	});

	it("test_plugin_status_legacyPauseFileOnly_namesTheFileNotAnEpochDate", async () => {
		const dir = seedDir();
		fs.writeFileSync(legacyPausePath(dir), "");
		expect(await statusJson()).toMatchObject({
			muted: true,
			muted_until: null,
		});
		const text = await statusText();
		expect(text).toContain("monitor-pause");
		expect(text).not.toContain("1970");
	});
});
