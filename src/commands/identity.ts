import type { Command } from "commander";
import { registerIdentityAdopt } from "./identity-adopt.js";
import {
	registerIdentityBind,
	registerIdentityUnbind,
} from "./identity-bind.js";
import { registerIdentityNew } from "./identity-new.js";
import { registerIdentityList, registerIdentityShow } from "./identity-show.js";

export function registerIdentity(program: Command): void {
	const identity = program
		.command("identity")
		.description(
			"Which identity this directory acts as, and the named ones on this machine",
		);
	registerIdentityShow(identity, program);
	registerIdentityList(identity, program);
	registerIdentityNew(identity, program);
	registerIdentityBind(identity, program);
	registerIdentityUnbind(identity, program);
	registerIdentityAdopt(identity, program);
}
