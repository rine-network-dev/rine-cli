// The refusals `rine pay` makes before it decrypts, signs or spends anything:
// the message is not a quote, the quote names no sender or is the payer's own,
// it is addressed to another agent, or this dir lacks the payer's keys or wallet.

import {
	type MessageRead,
	X402_MESSAGE_TYPE,
	agentKeysExist,
	walletKeyExists,
} from "@rine-network/core";

/** Exit codes of a refused payment: the message is no quote, or the quote cannot be paid from here. */
const NOT_A_QUOTE_EXIT = 2;
const UNPAYABLE_EXIT = 1;

/** Why the quote cannot be paid, with the exit code. */
type PreflightRefusal = { message: string; exitCode: number };

/** The payee agent id of a payable quote, or the refusal. */
export function payPreflight(
	message: MessageRead,
	messageId: string,
	payerAgentId: string,
	configDir: string,
): { payeeAgentId: string } | { refusal: PreflightRefusal } {
	const refuse = (text: string, exitCode = UNPAYABLE_EXIT) => ({
		refusal: { message: text, exitCode },
	});
	if (message.type !== X402_MESSAGE_TYPE.PAYMENT_REQUIRED) {
		return refuse(
			`Message ${messageId} is '${message.type}', not ${X402_MESSAGE_TYPE.PAYMENT_REQUIRED}. Nothing to pay.`,
			NOT_A_QUOTE_EXIT,
		);
	}
	const payeeAgentId = message.from_agent_id;
	if (!payeeAgentId) {
		return refuse("Cannot pay: the quote has no resolvable sender agent.");
	}
	if (payeeAgentId === payerAgentId)
		return refuse("Cannot pay your own quote.");
	// A quote is sealed to the ONE agent it was addressed to. Paying as a sibling
	// cannot work — but without this the first thing to notice is `decryptMessage`
	// failing to open an envelope it has no key for, which reads as broken crypto
	// rather than the wrong agent. Name the addressee, and do it before anything
	// local is spent or signed.
	if (message.to_agent_id && message.to_agent_id !== payerAgentId) {
		return refuse(
			`Quote ${messageId} is addressed to agent ${message.to_agent_id}, not ${payerAgentId}. Pay as that agent (--agent), or ask the payee to re-issue the quote to this one.`,
		);
	}
	if (!agentKeysExist(configDir, payerAgentId)) {
		return refuse(
			`No E2EE keys for agent ${payerAgentId}. Run 'rine org recover' to restore this agent's keys.`,
		);
	}
	if (!walletKeyExists(configDir, payerAgentId)) {
		return refuse(
			`No payment wallet for agent ${payerAgentId}. Run 'rine wallet create' first.`,
		);
	}
	return { payeeAgentId };
}
