/**
 * The relay's view of its hook as the CLI knows it: the options that name it and
 * the secret that verifies it. The server row, the tier and the DNS check live
 * in rine-core's `runRelay`.
 */

import { readFileSync } from "node:fs";
import {
	type ConfigDir,
	EmptyHookSecretError,
	type RelayFatalError,
	UnsupportedTierError,
	loadHookSecret,
} from "@rine-network/core";

export interface RelayOpts {
	agent?: string;
	hook: string;
	port: string;
	secretFile?: string;
	secretEnv?: string;
	staging?: boolean;
	verbose?: boolean;
}

/**
 * Resolve the HMAC secret: --secret-env > --secret-file > the persisted file.
 * Returns "" (after a stderr warning naming the three sources tried) when none is
 * found. An empty secret is NOT safe to run with: an attacker who controls the
 * body can compute `HMAC("", body)` and forge a "verified" self-send, so the
 * caller (relay.ts) HARD-REFUSES to start on an empty result — the relay never
 * enters the reconnect loop or opens the listener without a secret.
 */
export function resolveSecret(
	opts: RelayOpts,
	dir: ConfigDir,
	agentId: string,
): string {
	if (opts.secretEnv) {
		const v = process.env[opts.secretEnv];
		if (v) return v.trim();
	}
	if (opts.secretFile) return readFileSync(opts.secretFile, "utf-8").trim();
	const stored = loadHookSecret(dir.path, agentId, opts.hook);
	if (stored) return stored;
	process.stderr.write(
		`No hook secret found (tried --secret-env, --secret-file, and ${dir.shown}/funnel/${agentId}/${opts.hook}.secret) — all inbound requests will fail verification until one is provided.\n`,
	);
	return "";
}

/**
 * The CLI's words for a refusal `runRelay` threw before the relay started: the core
 * sentences are surface-neutral, so the two that name a CLI remedy are reworded here.
 */
export function relayRefusal(
	err: RelayFatalError,
	opts: RelayOpts,
	dir: ConfigDir,
	agentId: string,
): string {
	if (err instanceof EmptyHookSecretError) {
		return `No hook secret resolved for '${opts.hook}' — refusing to start. Provide one via --secret-env, --secret-file, or persist it under ${dir.shown}/funnel/${agentId}/${opts.hook}.secret.`;
	}
	if (err instanceof UnsupportedTierError) {
		return `${err.message} Upgrade the CLI to a newer build, or recreate the hook with a supported --tier.`;
	}
	return err.message;
}
