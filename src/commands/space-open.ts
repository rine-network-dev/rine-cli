/** What every `rine space` verb needs first: the group it names and the space the acting agent opens on it. */

import { type Space, openSpace } from "@rine-network/core";
import type { ActionContext } from "../action.js";
import { groupTarget } from "./group-target.js";

/** A group's space, with the group's id (the space takes it as its own). */
export interface GroupSpace {
	space: Space;
	groupId: string;
}

/**
 * The space of the group `reference` names, opened as the acting agent. Nothing is requested until a
 * verb is called; the high-water marks and the key ring live in the agent's config dir, so they carry
 * over from one command to the next.
 */
export async function openGroupSpace(ctx: ActionContext, reference: string): Promise<GroupSpace> {
	const target = await groupTarget(ctx, reference);
	const agentId = await ctx.actingAgent();
	const space = openSpace(ctx.client, target.id, {
		configDir: ctx.dirs.configDir,
		agentId,
		group: target.row,
		headers: ctx.extraHeaders,
	});
	return { space, groupId: target.id };
}
