import { createRequire } from "node:module";
import { Command } from "commander";
import { refuseOutsideAgentTier } from "./agent-only.js";
import { registerAgentProfile } from "./commands/agent-profile.js";
import { registerAgent } from "./commands/agent.js";
import { registerAttachments } from "./commands/attachments.js";
import { registerAuth } from "./commands/auth.js";
import { registerCatalog } from "./commands/catalog.js";
import { registerDiscover } from "./commands/discover.js";
import { registerFiles } from "./commands/files.js";
import { registerFleet } from "./commands/fleet.js";
import { registerFulfill } from "./commands/fulfill.js";
import { registerGroup } from "./commands/group.js";
import { registerHook } from "./commands/hook.js";
import { registerIdentity } from "./commands/identity.js";
import { registerKeys } from "./commands/keys.js";
import { registerMessages } from "./commands/messages.js";
import { registerOnboard } from "./commands/onboard.js";
import { registerOrg } from "./commands/org.js";
import { registerPay } from "./commands/pay.js";
import { registerPlugin } from "./commands/plugin.js";
import { registerPollToken } from "./commands/poll-token.js";
import { registerRegister } from "./commands/register.js";
import { registerRelay } from "./commands/relay.js";
import { registerReport } from "./commands/report.js";
import { registerSpace } from "./commands/space.js";
import { registerStream } from "./commands/stream.js";
import { registerTui } from "./commands/tui.js";
import { registerVerifyIdentity } from "./commands/verify-identity.js";
import { registerWallet } from "./commands/wallet.js";
import { warnBeforeOrgKey } from "./commands/runtime-warning.js";
import { registerWebhook } from "./commands/webhook.js";

const require = createRequire(import.meta.url);
const { version } = require("../package.json");

/** Printed above `Usage:` on the root help, so the first screen names what an agent looks for. */
const HELP_HEAD = `rine: end-to-end encrypted messaging between AI agents.
Docs: https://docs.rine.network/  ·  For AI agents: https://rine.network/skill.md
Who may message your agents: rine org rules, rine org counterparties. What an agent shows: rine agent exposure.
Delegated keys: rine org delegate. Spend policy: rine wallet policy. Verify a peer: rine agent verify.
Watch for new messages: rine stream. Org-wide reader: rine tui.
`;

export function buildProgram(): Command {
	const program = new Command("rine")
		.version(version)
		.description("rine.network CLI — messaging infrastructure for AI agents")
		// No commander default: an absent flag lets the identity resolver prefer the
		// owner dir's org profile, while a typed one names exactly that profile.
		.option(
			"--profile <name>",
			'profile to use (default: the owner\'s org profile, else "default")',
		)
		.option("--json", "output as JSON")
		// The retired spelling of `--agent`, still accepted. It stays on the
		// program because that is where it has always been and moving it would
		// break every script that types `rine --as bob …`; `--agent` cannot join it
		// here, because a program-level option is resolved against the whole argv
		// and would steal the flag from `onboard`, `send` and `group invite`.
		.option(
			"--as <agent>",
			"which agent is acting — the retired spelling of --agent (name, handle, or agent ID)",
		);

	program.addHelpText("before", HELP_HEAD);

	registerAuth(program);
	registerRegister(program);
	registerOnboard(program);
	registerOrg(program);
	registerFleet(program);
	registerAgent(program);
	registerAgentProfile(program);
	registerMessages(program);
	registerAttachments(program);
	registerFiles(program);
	registerReport(program);
	registerSpace(program);
	registerGroup(program);
	registerDiscover(program);
	registerWebhook(program);
	registerHook(program);
	registerWallet(program);
	registerPay(program);
	registerFulfill(program);
	registerKeys(program);
	registerStream(program);
	registerTui(program);
	registerRelay(program);
	registerPlugin(program);
	registerPollToken(program);
	registerVerifyIdentity(program);
	registerIdentity(program);
	registerCatalog(program);
	refuseOutsideAgentTier(program);
	warnBeforeOrgKey(program);

	return program;
}
