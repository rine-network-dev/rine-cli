// `rine fulfill <message-id>`. Drives the REAL command: fetch the payment message,
// run the CLI pre-checks (type, sender, addressee, keys, facilitator spec), hand
// the payment to rine-core's SHARED `fulfillPayment` ladder and render its typed
// result (JSON/table, receipt id, exit code). The ladder itself (decrypt, sender
// guard, ref-bind, refusal receipts, verify/settle) is owned by rine-core's
// payee-fulfill tests, so only its public seam is stubbed: this lane owns the CLI
// wiring and rendering, not a re-run of the ladder.

import * as core from "@rine-network/core";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerFulfill } from "../src/commands/fulfill.js";

const API_URL = "https://test.rine.network";
const PAYER = "11111111-1111-1111-1111-111111111111";
const PAYEE = "22222222-2222-2222-2222-222222222222";
/** A third agent: the payment may be sealed to it instead of the acting payee. */
const SIBLING = "33333333-3333-3333-3333-333333333333";
const MESSAGE_ID = "payment-msg-1";
const QUOTE_ID = "quote-msg-1";
const EURC = "0x0000000000000000000000000000000000000001";
const PAY_TO = "0x00000000000000000000000000000000000000ff";
const REGISTRY_EURC = "0x808456652fdb597867f38412077a9182bf77359f";
const SEPOLIA = "eip155:84532";

// The facilitator echoes the v1 network SLUG (never CAIP-2) into the settlement.
const SETTLEMENT: core.SettlementResponse = {
	success: true,
	transaction: "0xdeadbeef",
	network: "base-sepolia",
	payer: PAYER,
};
const RECEIPT = {
	id: "receipt-msg-1",
	conversation_id: "conv-1",
} as core.MessageRead;

type Fulfilment = Awaited<ReturnType<typeof core.fulfillPayment>>;

/** A ladder result that reached the facilitator and threaded `receipt`. */
function fulfilled(
	status: core.FulfillReceipt["status"] = core.FULFILL_STATUS.SETTLED,
	receiptBody: core.SettlementResponse = SETTLEMENT,
	quoteMessageId: string | null = QUOTE_ID,
): Fulfilment {
	return {
		status,
		receipt: RECEIPT,
		outcome: {
			status,
			receiptBody,
			verification: { isValid: true, payer: PAYER },
			matchedQuote: {
				quoteMessageId,
				amount: "100000",
				asset: EURC,
				network: SEPOLIA,
			},
		},
	};
}

function refused(
	status:
		| typeof core.FULFILL_STATUS.PAYMENT_REFUSED
		| typeof core.FULFILL_STATUS.MALFORMED_PAYLOAD,
	code: core.X402ErrorCode,
): Fulfilment {
	return {
		status,
		error: new core.X402Error(code, `why ${code}`),
		receipt: RECEIPT,
	};
}

function paymentMessage(
	overrides: Record<string, unknown> = {},
): core.MessageRead {
	return {
		id: MESSAGE_ID,
		conversation_id: "conv-1",
		type: "rine.v1.x402_payment",
		from_agent_id: PAYER,
		to_agent_id: PAYEE,
		encrypted_payload: "ciphertext-payment",
		encryption_version: "hpke-hybrid-v2",
		created_at: "2026-07-20T00:00:00Z",
		...overrides,
	} as unknown as core.MessageRead;
}

const fulfillMock = () => core.fulfillPayment as ReturnType<typeof vi.fn>;
const ladderParams = () =>
	fulfillMock().mock.calls[0]?.[0] as core.PayeeFulfillParams;

beforeEach(() => {
	vi.spyOn(console, "log").mockImplementation(() => {});
	vi.spyOn(console, "error").mockImplementation(() => {});
	vi.spyOn(core, "resolveConfigDir").mockReturnValue(
		core.configDirAt("/tmp/test-rine-fulfill"),
	);
	vi.spyOn(core, "resolveApiUrl").mockReturnValue(API_URL);
	vi.spyOn(core, "resolveOwnerDir").mockReturnValue("/tmp/test-rine-owner");
	vi.spyOn(core, "resolveAuth").mockReturnValue(undefined);
	vi.spyOn(core, "getOrRefreshToken").mockResolvedValue("test-token");
	vi.spyOn(core, "actingRoster").mockResolvedValue([
		{ id: PAYEE, name: "payee" },
	] as never);
	vi.spyOn(core, "resolveAgent").mockResolvedValue({ agentId: PAYEE });
	vi.spyOn(core, "agentKeysExist").mockReturnValue(true);

	vi.spyOn(core.HttpClient.prototype, "get").mockImplementation(
		(path: string) => {
			if (path === `/messages/${MESSAGE_ID}`)
				return Promise.resolve(paymentMessage());
			return Promise.reject(new Error(`Unknown GET ${path}`));
		},
	);
	// The command must NEVER post directly: every receipt goes through the ladder.
	vi.spyOn(core.HttpClient.prototype, "post").mockRejectedValue(
		new Error("fulfill must reply via fulfillPayment, not client.post"),
	);
	vi.spyOn(core, "fulfillPayment").mockResolvedValue(fulfilled());
});

afterEach(() => {
	vi.restoreAllMocks();
	process.exitCode = undefined;
});

function makeProgram(globalOpts: Record<string, unknown> = {}): Command {
	const program = new Command();
	program.option("--json", "Output JSON");
	program.option("--profile <profile>", "Profile name");
	program.option("--as <handle>", "Act as agent");
	vi.spyOn(program, "opts").mockReturnValue(globalOpts);
	registerFulfill(program);
	return program;
}

function run(...argv: string[]): Promise<Command> {
	return makeProgram({ json: true }).parseAsync(["node", "rine", ...argv]);
}

/** Parse the last `printJson` payload (the fulfill result) off the console spy. */
function lastJson(): Record<string, unknown> {
	const calls = (console.log as ReturnType<typeof vi.fn>).mock.calls;
	return JSON.parse(calls[calls.length - 1]?.[0] as string);
}

describe("rine fulfill — hand-off to the shared ladder", () => {
	it("hands the payment, the payee and the payer to the ladder", async () => {
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");

		expect(core.fulfillPayment).toHaveBeenCalledTimes(1);
		expect(ladderParams()).toMatchObject({
			messageId: MESSAGE_ID,
			payeeAgentId: PAYEE,
			payerAgentId: PAYER,
			emitMarker: true,
			expected: {
				payTo: undefined,
				expectAmount: undefined,
				expectAsset: undefined,
				expectNetwork: undefined,
			},
		});
		expect(ladderParams().message.conversation_id).toBe("conv-1");
		expect(ladderParams().facilitator.url).toBe("https://fac.test");
	});

	it("resolves a preset facilitator name to its base URL", async () => {
		await run("fulfill", MESSAGE_ID, "--facilitator", "payai");
		expect(ladderParams().facilitator.url).toBe(
			"https://facilitator.payai.network",
		);
	});

	it("forwards the --pay-to/--expect-* terms as the expected terms", async () => {
		await run(
			"fulfill",
			MESSAGE_ID,
			"--facilitator",
			"https://fac.test",
			"--pay-to",
			PAY_TO,
			"--expect-amount",
			"0.10",
			"--expect-asset",
			REGISTRY_EURC,
			"--expect-network",
			SEPOLIA,
		);
		expect(ladderParams().expected).toEqual({
			payTo: PAY_TO,
			expectAmount: "0.10",
			expectAsset: REGISTRY_EURC,
			expectNetwork: SEPOLIA,
		});
	});

	it("--no-marker forwards emitMarker=false (fully sealed receipt)", async () => {
		await run(
			"fulfill",
			MESSAGE_ID,
			"--facilitator",
			"https://fac.test",
			"--no-marker",
		);
		expect(ladderParams().emitMarker).toBe(false);
	});
});

describe("rine fulfill — settled and failed settlements", () => {
	it("reports a settlement with the receipt id and the matched quote (exit 0)", async () => {
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson()).toEqual({
			status: "settled",
			receipt_id: "receipt-msg-1",
			conversation_id: "conv-1",
			success: true,
			transaction: "0xdeadbeef",
			network: "base-sepolia",
			payer: PAYER,
			matched_quote: {
				message_id: QUOTE_ID,
				amount: "100000",
				asset: EURC,
				network: SEPOLIA,
			},
		});
		expect(process.exitCode).toBeUndefined();
	});

	it("surfaces a null quote message-id for an operator override", async () => {
		fulfillMock().mockResolvedValue(
			fulfilled(core.FULFILL_STATUS.SETTLED, SETTLEMENT, null),
		);
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson().matched_quote).toMatchObject({ message_id: null });
		expect(process.exitCode).toBeUndefined();
	});

	it.each([
		[core.FULFILL_STATUS.VERIFICATION_FAILED, "signature_mismatch"],
		[core.FULFILL_STATUS.SETTLEMENT_FAILED, "insufficient_funds"],
	] as const)("reports %s with a null transaction and exits 1", async (status, reason) => {
		fulfillMock().mockResolvedValue(
			fulfilled(status, {
				success: false,
				transaction: "",
				network: SEPOLIA,
				payer: PAYER,
				errorReason: reason,
			}),
		);
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson()).toMatchObject({
			status,
			receipt_id: "receipt-msg-1",
			success: false,
			transaction: null,
		});
		expect(process.exitCode).toBe(1);
	});
});

describe("rine fulfill — refusals and retryable outcomes", () => {
	it.each([
		[core.FULFILL_STATUS.PAYMENT_REFUSED, core.X402_ERROR.NO_QUOTE, "Refusing to settle"],
		[core.FULFILL_STATUS.PAYMENT_REFUSED, core.X402_ERROR.INAUTHENTIC_SENDER, "Refusing to settle"],
		[core.FULFILL_STATUS.MALFORMED_PAYLOAD, core.X402_ERROR.MALFORMED_PAYLOAD, "Malformed payment payload"],
	] as const)("reports %s (%s) with the receipt id and exits 1", async (status, code, headline) => {
		fulfillMock().mockResolvedValue(refused(status, code));
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson()).toEqual({
			status,
			code,
			detail: `why ${code}`,
			receipt_id: "receipt-msg-1",
		});
		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining(`${headline}: why ${code}`),
		);
		expect(process.exitCode).toBe(1);
	});

	it("leaves the thread open when the payer's key could not be read (exit 1)", async () => {
		fulfillMock().mockResolvedValue({
			status: core.FULFILL_STATUS.SENDER_UNVERIFIABLE,
			error: new core.X402Error(
				core.X402_ERROR.SENDER_UNVERIFIABLE,
				"key unreadable",
			),
		});
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson()).toEqual({
			status: "sender-unverifiable",
			detail: "key unreadable",
		});
		expect(process.exitCode).toBe(1);
	});

	it("surfaces a facilitator HTTP failure as facilitator-error (exit 1)", async () => {
		fulfillMock().mockResolvedValue({
			status: core.FULFILL_STATUS.FACILITATOR_ERROR,
			error: new core.X402FacilitatorError("verify 400", 400, {
				error: "no resource",
			}),
		});
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(lastJson()).toEqual({
			status: "facilitator-error",
			facilitator_status: 400,
			detail: "verify 400",
		});
		expect(console.error).toHaveBeenCalledWith("Facilitator error (400): verify 400");
		expect(process.exitCode).toBe(1);
	});
});

describe("rine fulfill — CLI pre-checks (nothing reaches the ladder)", () => {
	it("rejects a non-x402_payment message (exit 2)", async () => {
		(
			core.HttpClient.prototype.get as ReturnType<typeof vi.fn>
		).mockResolvedValue(paymentMessage({ type: "rine.v1.dm" }));
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(process.exitCode).toBe(2);
		expect(core.fulfillPayment).not.toHaveBeenCalled();
	});

	it("refuses a payment addressed to a sibling, naming the addressee (exit 1)", async () => {
		// Only the addressee holds the key that opens it. Refuse before the
		// facilitator or any receipt, and say which agent it was for.
		(
			core.HttpClient.prototype.get as ReturnType<typeof vi.fn>
		).mockResolvedValue(paymentMessage({ to_agent_id: SIBLING }));

		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");

		expect(process.exitCode).toBe(1);
		const stderr = (console.error as ReturnType<typeof vi.fn>).mock.calls
			.map((c) => String(c[0]))
			.join("\n");
		expect(stderr).toContain(SIBLING);
		expect(core.fulfillPayment).not.toHaveBeenCalled();
	});

	it("refuses fulfilling your own payment (exit 1)", async () => {
		(core.resolveAgent as ReturnType<typeof vi.fn>).mockResolvedValue({
			agentId: PAYER,
		});
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(process.exitCode).toBe(1);
		expect(core.fulfillPayment).not.toHaveBeenCalled();
	});

	it("refuses when the payee has no local E2EE keys (exit 1)", async () => {
		(core.agentKeysExist as ReturnType<typeof vi.fn>).mockReturnValue(false);
		await run("fulfill", MESSAGE_ID, "--facilitator", "https://fac.test");
		expect(process.exitCode).toBe(1);
		expect(core.fulfillPayment).not.toHaveBeenCalled();
	});

	it("errors on an unknown facilitator spec before any external call (exit 2)", async () => {
		await run("fulfill", MESSAGE_ID, "--facilitator", "not-a-facilitator");
		expect(process.exitCode).toBe(2);
		expect(core.fulfillPayment).not.toHaveBeenCalled();
	});
});
