// `rine fulfill <message-id>` (payee): settle a RECEIVED in-thread
// `rine.v1.x402_payment` and reply with a `rine.v1.x402_receipt` so the payer's
// thread reaches a terminal state. Decrypts the signed payment, verifies then
// settles it via the configured facilitator (plain external HTTP — never rine),
// and sends the receipt in the SAME conversation. Settle-first: on an invalid
// verification, settlement is skipped and a `success:false` receipt is sent so
// the payer still reaches `payment-failed`.
//
// The payee NEVER trusts the payer-echoed `pp.accepted`. It binds the
// payment to the ONE quote it answers — the signed `extensions[quoteMessageId]`
// ref — loads THAT payee-issued quote by id and reconciles against it. A payment
// with no/forged/cross-conversation ref fails CLOSED: it settles nothing but still
// threads a `payment-failed` refusal receipt, so the payer reaches a terminal
// state (only a facilitator outage or an unreadable sender key sends none).
// Explicit operator expected-terms authorise an out-of-band quote. ALL of that
// (decrypt, ref-load, reconcile, verify, settle, receipt) is rine-core's
// `fulfillPayment`; this command runs the CLI pre-checks, wires the message plane
// to it and renders the typed result (`x402-receipt.ts`). The payee signs
// nothing (it holds no payer wallet); it only needs its E2EE keys to decrypt the
// payment and its own self-sealed quote, and to encrypt the receipt.

import {
	FULFILL_STATUS,
	type FacilitatorConfig,
	type MessageRead,
	X402_MESSAGE_TYPE,
	agentKeysExist,
	fulfillPayment,
	parseFacilitatorHeaders,
	resolveFacilitatorConfig,
} from "@rine-network/core";
import type { Command } from "commander";
import { withClient } from "../action.js";
import { actorOption } from "../actor.js";
import { printError, printJson } from "../output.js";
import {
	reportFulfill,
	reportRefusal,
	reportRetryable,
} from "../x402-receipt.js";

function collectHeader(v: string, acc: string[]): string[] {
	acc.push(v);
	return acc;
}

export function registerFulfill(program: Command): void {
	program
		.command("fulfill")
		.description(
			"Settle a received x402_payment via the facilitator and reply with an x402_receipt. " +
				"The payment is bound to the ONE payee-issued x402_payment_required quote it " +
				"references (the signed quoteMessageId) and reconciled against THAT quote " +
				"(payTo/amount/asset/network/scheme) — the payer's echoed terms are never trusted. " +
				"A payment carrying no/forged/cross-conversation quote reference REFUSES to settle " +
				"(fail closed) unless explicit expected terms " +
				"(--pay-to/--expect-amount/--expect-asset/--expect-network) authorise an " +
				"out-of-band quote.",
		)
		.argument("<message-id>", "ID of the received rine.v1.x402_payment")
		.addOption(actorOption(
			"which agent is acting, as payee (name, handle, or agent ID)",
		))
		.option(
			"--facilitator <preset|url>",
			"Facilitator preset (cdp | payai | x402-rs) or an http(s):// base URL",
			"payai",
		)
		.option(
			"--facilitator-header <k:v>",
			"Auth header for the facilitator (repeatable), e.g. 'Authorization: Bearer …'",
			collectHeader,
			[] as string[],
		)
		.option("--verify-path <path>", "Override the facilitator /verify path")
		.option("--settle-path <path>", "Override the facilitator /settle path")
		.option(
			"--pay-to <address>",
			"Out-of-band quote: expected payee wallet (0x). Requires --expect-amount/--expect-asset/--expect-network; overrides the referenced quote (no quoteMessageId needed)",
		)
		.option(
			"--expect-amount <major>",
			"Out-of-band quote: expected amount in MAJOR units (e.g. 1.00). Overpayment is accepted, underpayment refused",
		)
		.option(
			"--expect-asset <address>",
			"Out-of-band quote: expected token contract (0x)",
		)
		.option(
			"--expect-network <caip2>",
			"Out-of-band quote: expected CAIP-2 network (e.g. eip155:8453)",
		)
		.option("--no-marker", "Omit the cleartext status marker (fully sealed)")
		.action(
			withClient(
				program,
				async (
					{ client, gOpts, dirs: { configDir }, actingAgent },
					messageId: string,
					opts: {
						agent?: string;
						facilitator: string;
						facilitatorHeader: string[];
						verifyPath?: string;
						settlePath?: string;
						payTo?: string;
						expectAmount?: string;
						expectAsset?: string;
						expectNetwork?: string;
						marker?: boolean;
					},
				) => {
					// Resolved BEFORE the fetch (see `ActorLadder.actingAgent`).
					const payeeAgentId = await actingAgent();

					const message = (await client.get(
						`/messages/${messageId}`,
					)) as MessageRead;

					if (message.type !== X402_MESSAGE_TYPE.PAYMENT) {
						printError(
							`Message ${messageId} is '${message.type}', not ${X402_MESSAGE_TYPE.PAYMENT}. Nothing to fulfil.`,
						);
						process.exitCode = 2;
						return;
					}

					// The payer (who receives the receipt) is the payment's sender; the
					// payee (this agent, who decrypts + settles) is its recipient.
					const payerAgentId = message.from_agent_id;
					if (!payerAgentId) {
						printError("Cannot fulfil: the payment has no resolvable sender.");
						process.exitCode = 1;
						return;
					}
					if (payeeAgentId === payerAgentId) {
						printError("Cannot fulfil your own payment.");
						process.exitCode = 1;
						return;
					}
					// A payment is sealed to the ONE agent it was addressed to.
					// Settling as a sibling cannot work — and without this the first
					// symptom is `decryptMessage` failing to open an envelope it has
					// no key for, which reads as broken crypto rather than the wrong
					// agent. Name the addressee, and do it before the facilitator is
					// reached and before any receipt is threaded.
					if (message.to_agent_id && message.to_agent_id !== payeeAgentId) {
						printError(
							`Payment ${messageId} is addressed to agent ${message.to_agent_id}, not ${payeeAgentId}. ` +
								"Fulfil as that agent (--agent) — only the addressee holds the key that opens it.",
						);
						process.exitCode = 1;
						return;
					}
					if (!agentKeysExist(configDir, payeeAgentId)) {
						printError(
							`No E2EE keys for agent ${payeeAgentId}. Run 'rine org recover' to restore this agent's keys.`,
						);
						process.exitCode = 1;
						return;
					}

					let facilitator: FacilitatorConfig;
					try {
						facilitator = resolveFacilitatorConfig(opts.facilitator, {
							headers: parseFacilitatorHeaders(opts.facilitatorHeader),
							verifyPath: opts.verifyPath,
							settlePath: opts.settlePath,
						});
					} catch (err) {
						printError(err instanceof Error ? err.message : String(err));
						process.exitCode = 2;
						return;
					}

					const result = await fulfillPayment({
						client,
						configDir,
						message,
						messageId,
						payeeAgentId,
						payerAgentId,
						expected: {
							payTo: opts.payTo,
							expectAmount: opts.expectAmount,
							expectAsset: opts.expectAsset,
							expectNetwork: opts.expectNetwork,
						},
						facilitator,
						emitMarker: opts.marker !== false,
					});

					switch (result.status) {
						case FULFILL_STATUS.SENDER_UNVERIFIABLE:
							reportRetryable(Boolean(gOpts.json), result.error);
							return;
						case FULFILL_STATUS.FACILITATOR_ERROR:
							reportRetryable(
								Boolean(gOpts.json),
								result.error,
								{ facilitator_status: result.error.status ?? null },
								`Facilitator error${result.error.status ? ` (${result.error.status})` : ""}: ${result.error.message}`,
							);
							return;
						case FULFILL_STATUS.PAYMENT_REFUSED:
						case FULFILL_STATUS.MALFORMED_PAYLOAD:
							reportRefusal(Boolean(gOpts.json), result);
							return;
						default:
							reportFulfill(Boolean(gOpts.json), result.outcome, result.receipt);
							// exit 0 only when the payee actually got paid; a sent failure
							// receipt (verification/settlement failure) is a non-zero result.
							if (result.status !== FULFILL_STATUS.SETTLED) process.exitCode = 1;
					}
				},
			),
		);
}
