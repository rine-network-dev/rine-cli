/**
 * Who an agent has already sent files to, so the first attachment to a new recipient can ask a
 * person for a yes and the later ones do not. One small JSON file per agent in the config dir.
 *
 * Losing or failing to read the file only asks again, which is the safe direction, so there is
 * no lock: two sends racing may both ask, and the last write wins.
 */

import * as fs from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "@rine-network/core";

function peersPath(configDir: string, agentId: string): string {
	const stem = agentId.toLowerCase().replace(/[^a-z0-9._-]/g, "_").slice(0, 128) || "default";
	return join(configDir, `attach_peers_${stem}.json`);
}

function readPeers(path: string): string[] {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(path, "utf-8"));
		const peers = (parsed as { peers?: unknown } | null)?.peers;
		return Array.isArray(peers) ? peers.filter((peer): peer is string => typeof peer === "string") : [];
	} catch {
		return [];
	}
}

/** Whether `agentId` has sent attachments to `peer` before. */
export function hasSentAttachmentsTo(configDir: string, agentId: string, peer: string): boolean {
	return readPeers(peersPath(configDir, agentId)).includes(peer.toLowerCase());
}

/** Records that `agentId` has sent attachments to `peer`. */
export function rememberAttachmentPeer(configDir: string, agentId: string, peer: string): void {
	const path = peersPath(configDir, agentId);
	const known = readPeers(path);
	const key = peer.toLowerCase();
	if (known.includes(key)) return;
	writeAtomic(path, `${JSON.stringify({ peers: [...known, key] }, null, 2)}\n`);
}
