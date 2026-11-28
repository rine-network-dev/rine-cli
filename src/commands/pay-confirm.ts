// The person's yes that `rine pay` asks for when the spend policy says a payment
// may not go ahead on its own (core `paymentConfirmReason`). On a terminal it
// shows what would be paid and asks y/N; with no terminal there is no one to
// ask, so it refuses with the reason. A terminal is not proof of a person: a model
// with a shell can drive one, so this stops accidents, not a hostile local process
// (the model-proof confirm is MCP elicitation).

import {
	PAY_CONFIRM_WHY,
	type PayConfirm,
	type PaymentRequirements,
	requirementAmount,
} from "@rine-network/core";
import { printError } from "../output.js";
import { promptConfirm } from "../prompt.js";

/** True when the payment may go ahead: no reason to ask, or a person said yes. */
export async function confirmPayment(
	reason: PayConfirm | null,
	req: PaymentRequirements,
	payeeAgentId: string,
): Promise<boolean> {
	if (reason === null) return true;
	if (process.stdin.isTTY !== true) {
		printError(
			`Payment refused (${reason}): ${PAY_CONFIRM_WHY[reason]}. Approve it by running 'rine pay' in a terminal.`,
		);
		return false;
	}
	console.error(`This payment needs your yes: ${PAY_CONFIRM_WHY[reason]}.`);
	console.error(`  Amount:  ${requirementAmount(req)} (atomic units)`);
	console.error(`  Asset:   ${req.asset}`);
	console.error(`  Network: ${req.network}`);
	console.error(`  Payee:   agent ${payeeAgentId}, wallet ${req.payTo}`);
	const yes = await promptConfirm("Pay this quote?");
	if (!yes) printError("Payment not sent.");
	return yes;
}
