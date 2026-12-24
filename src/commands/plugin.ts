// `rine plugin`: what the rine plugin for Claude Code and Codex does in this folder, changed from the person's own terminal.
// The files are the plugin's own: sealed prefs and lease under <rine config dir>/state/cc/, read and written through the generated copy
// of the plugin's state modules (src/plugin-state/, scripts/gen-plugin-state.mjs). The plugin's file guard refuses these verbs to the
// model's shell, so a mute is always the person's choice.

import { readdir, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolveConfigDir } from "@rine-network/core";
import { Argument, type Command } from "commander";
import { withErrorHandler } from "../action.js";
import { readIdentityLoosely } from "../identity-files.js";
import {
	printError,
	printJson,
	printMutationOk,
	printTable,
} from "../output.js";
import { daemonState, nodePorts } from "../plugin-ports.js";
import { LEASE_TTL_MS, createLease } from "../plugin-state/lease.js";
import {
	type MuteSpec,
	hasLegacyPause,
	isMuted,
	muteDeadline,
	readPrefs,
	updatePrefs,
	withMute,
} from "../plugin-state/prefs.js";
import { daemonSocketPath, isAgentId, stateDir } from "../plugin-state/refs.js";
import type { RinePrefs } from "../plugin-state/types.js";
import { registerPluginConsent } from "./plugin-consent.js";

const MUTE_SPECS: readonly MuteSpec[] = ["1h", "8h", "off-hours", "forever"];

const untilText = (until: number | "forever"): string =>
	until === "forever"
		? "until you unmute"
		: `until ${new Date(until).toLocaleString()}`;

interface OwnerSession {
	agent_id: string;
	session_id: string;
	cwd: string;
	heartbeat_age_s: number;
}

/** The agents that have a state folder here; the plugin keys each lease by the agent its session resolved, so every folder is read rather than guessing one. */
async function agentIds(rineDir: string): Promise<string[]> {
	const names = await readdir(`${stateDir(rineDir)}/agents`).catch(() => []);
	return names.filter(isAgentId);
}

/** The session that holds the agent's stream lease right now, or null when the lease is absent, released or past its time to live. */
async function ownerSession(
	rineDir: string,
	agentId: string,
): Promise<OwnerSession | null> {
	const lease = createLease(nodePorts, {
		rineDir,
		agentId,
		nonce: "",
		sessionId: "",
		cwd: "",
	});
	const read = await lease.read().catch(() => null);
	if (read?.status !== "ok") return null;
	const age = Date.now() - read.lease.heartbeatAt;
	if (read.lease.releasedAt !== null || age > LEASE_TTL_MS) return null;
	return {
		agent_id: agentId,
		session_id: read.lease.sessionId,
		cwd: read.lease.cwd,
		heartbeat_age_s: Math.round(age / 1000),
	};
}

/** Every live lease in the folder, one per agent that has a session streaming. */
async function ownerSessions(rineDir: string): Promise<OwnerSession[]> {
	const owners = await Promise.all(
		(await agentIds(rineDir)).map((id) => ownerSession(rineDir, id)),
	);
	return owners.filter((owner) => owner !== null);
}

/** The Codex daemon's socket for the dir, placed as the plugin places it (the rule lives in the generated refs). */
const daemonSocket = (dir: string): Promise<string> =>
	daemonSocketPath((path) => realpath(path).catch(() => undefined), dir, {
		runtimeDir: process.env.XDG_RUNTIME_DIR,
		tmpDir: tmpdir(),
		uid: process.getuid?.() ?? null,
	});

/** What the Muted row says after "yes": the deadline, or, when only the old pause file mutes, that file. */
const mutedText = (until: RinePrefs["mutedUntil"]): string =>
	until === null
		? "paused by the old monitor-pause file; `rine plugin unmute` clears it"
		: untilText(until);

async function showStatus(json: boolean | undefined): Promise<void> {
	const dir = resolveConfigDir().path;
	const prefs = await readPrefs(nodePorts, dir);
	const legacy = await hasLegacyPause(nodePorts, dir);
	const muted = isMuted(prefs, Date.now(), legacy);
	const daemon = await daemonState(await daemonSocket(dir));
	const status = {
		handle: readIdentityLoosely(dir)?.handle ?? null,
		muted,
		muted_until: muted ? prefs.mutedUntil : null,
		owner_sessions: await ownerSessions(dir),
		daemon_running: daemon.running,
		daemon_note: daemon.note,
	};
	if (json) {
		printJson(status);
		return;
	}
	printTable([
		{ Field: "Handle", Value: status.handle ?? "-" },
		{
			Field: "Muted",
			Value: muted ? `yes, ${mutedText(prefs.mutedUntil)}` : "no",
		},
		{
			Field: "Owner sessions",
			Value:
				status.owner_sessions
					.map((owner) => `${owner.session_id} (${owner.cwd})`)
					.join(", ") || "-",
		},
		{
			Field: "Daemon",
			Value: status.daemon_running
				? "running"
				: `not running${status.daemon_note === null ? "" : ` (${status.daemon_note})`}`,
		},
	]);
}

/** Writes `mutedUntil` (a deadline, or null to unmute) into the prefs file; the plugin's sessions pick it up on their next read. */
async function setMute(
	until: number | "forever" | null,
	json: boolean | undefined,
): Promise<void> {
	const dir = resolveConfigDir().path;
	const saved = await updatePrefs(nodePorts, dir, (prefs) =>
		withMute(prefs, until),
	);
	if (saved.status === "failed") {
		printError(`could not write the plugin prefs under ${dir}/state/cc/`);
		process.exitCode = 1;
		return;
	}
	printMutationOk(
		until === null ? "Unmuted." : `Muted ${untilText(until)}.`,
		json,
	);
}

export function registerPlugin(program: Command): void {
	const plugin = program
		.command("plugin")
		.description(
			"Mute or unmute the rine plugin for Claude Code and Codex, and see its state here",
		);

	plugin
		.command("status")
		.description(
			"Show the identity, mute, owner session and daemon of the plugin in this folder",
		)
		.action(withErrorHandler(program, (gOpts) => showStatus(gOpts.json)));

	plugin
		.command("mute")
		.description("Stop the plugin's new-message notes for a while")
		.addArgument(
			new Argument("[for]", "how long").choices(MUTE_SPECS).default("1h"),
		)
		.action(
			withErrorHandler(program, async (gOpts, spec: MuteSpec) =>
				setMute(muteDeadline(spec, Date.now()), gOpts.json),
			),
		);

	plugin
		.command("unmute")
		.description("Resume the plugin's new-message notes")
		.action(withErrorHandler(program, (gOpts) => setMute(null, gOpts.json)));

	registerPluginConsent(plugin, program);
}
