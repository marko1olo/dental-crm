import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { withTenantWriteCtx, withTenantReadCtx } from "../../db/rls.js";
import { fiscalSagaAttempts, organizations } from "../../db/schema.js";
import {
	executePaymentFiscalSaga,
	issueCorrectionReceiptForSaga,
	mapFiscalTransportErrorToRussian,
	probeUnknownFiscalSaga,
	type FiscalSagaTransport,
} from "../../services/fiscal/paymentFiscalSagaService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("paymentFiscalSagaRussianErrors", 1);

describe("PaymentFiscalSaga probe error messages (clean Russian UI copy)", () => {
	let attemptIdMismatch = "";
	let attemptIdNoTransport = "";
	let attemptIdProbeThrow = "";
	let attemptIdCorrThrow = "";
	let attemptIdCorrTimeout = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Тест Кассы Русские Ошибки",
					inn: "7701000099",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();

			const [a1, a2, a3, a4, a5] = await tx
				.insert(fiscalSagaAttempts)
				.values([
					{
						organizationId: ORG_ID,
						operationType: "sell",
						attemptEpoch: 1,
						externalRequestId: randomUUID(),
						idempotencyKey: randomUUID(),
						state: "KKT_UNKNOWN_TIMEOUT",
						lastKnownFdBeforeSend: 100,
						receiptTotalKopecks: 150_000n,
						payloadSha256: "a".repeat(64),
					},
					{
						organizationId: ORG_ID,
						operationType: "sell",
						attemptEpoch: 1,
						externalRequestId: randomUUID(),
						idempotencyKey: randomUUID(),
						state: "KKT_UNKNOWN_TIMEOUT",
						lastKnownFdBeforeSend: 200,
						receiptTotalKopecks: 200_000n,
						payloadSha256: "b".repeat(64),
					},
					{
						organizationId: ORG_ID,
						operationType: "sell",
						attemptEpoch: 1,
						externalRequestId: randomUUID(),
						idempotencyKey: randomUUID(),
						state: "KKT_UNKNOWN_TIMEOUT",
						lastKnownFdBeforeSend: 201,
						receiptTotalKopecks: 250_000n,
						payloadSha256: "c".repeat(64),
					},
					{
						organizationId: ORG_ID,
						operationType: "sell",
						attemptEpoch: 1,
						externalRequestId: randomUUID(),
						idempotencyKey: randomUUID(),
						state: "FAILED_REVERSIBLE",
						lastKnownFdBeforeSend: 202,
						receiptTotalKopecks: 300_000n,
						payloadSha256: "d".repeat(64),
					},
					{
						organizationId: ORG_ID,
						operationType: "sell",
						attemptEpoch: 1,
						externalRequestId: randomUUID(),
						idempotencyKey: randomUUID(),
						state: "FAILED_REVERSIBLE",
						lastKnownFdBeforeSend: 203,
						receiptTotalKopecks: 350_000n,
						payloadSha256: "e".repeat(64),
					},
				])
				.returning();
			attemptIdMismatch = a1?.id ?? "";
			attemptIdNoTransport = a2?.id ?? "";
			attemptIdProbeThrow = a3?.id ?? "";
			attemptIdCorrThrow = a4?.id ?? "";
			attemptIdCorrTimeout = a5?.id ?? "";
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("returns clear Russian message on FN archive mismatch", async () => {
		const res = await probeUnknownFiscalSaga({
			organizationId: ORG_ID,
			sagaAttemptId: attemptIdMismatch,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			request: {
				fnArchiveMatch: {
					fnNumber: "9999078900012345",
					fdNumber: 99,
					fpd: "12345678",
					totalKopecks: 150_000,
					payloadSha256: "c".repeat(64),
				},
			},
		});
		assert.equal(res.state, "FAILED_REVERSIBLE");
		assert.ok(res.errorMessage?.includes("не совпала"));
		assert.equal(/[A-Za-z]{3,}/.test(res.errorMessage ?? ""), false);
	});

	test("returns clear Russian message when transport and FN probe payload are absent", async () => {
		const res = await probeUnknownFiscalSaga({
			organizationId: ORG_ID,
			sagaAttemptId: attemptIdNoTransport,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
		});
		assert.equal(res.state, "FN_ARCHIVE_PROBED");
		assert.ok(res.errorMessage?.includes("Не подключён обмен с кассой"));
		assert.equal(/[A-Za-z]{3,}/.test(res.errorMessage ?? ""), false);
	});

	test("sanitizes raw network/SQL/timeout errors in executePaymentFiscalSaga, probeUnknownFiscalSaga and issueCorrectionReceiptForSaga", async () => {
		const abortErr = new Error("The operation was aborted due to timeout");
		abortErr.name = "AbortError";
		const connErr = new Error("connect ECONNREFUSED 127.0.0.1:16732");
		const sqlErr = new Error("SELECT * FROM fiscal_queue failed: syntax error");

		const sendAbortRes = await executePaymentFiscalSaga({
			organizationId: ORG_ID,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			operationType: "sell",
			idempotencyKey: randomUUID(),
			totalKopecks: 100_000,
			receiptPayloadSnapshot: { totalKopecks: 100_000 },
			transport: {
				async sendReceipt() {
					throw abortErr;
				},
				async probeUnknownReceipt() {
					return { outcome: "still_pending_ambiguous" };
				},
			},
		});
		assert.equal(sendAbortRes.outcome, "unknown_timeout_probe_required");
		assert.equal(sendAbortRes.attempt.errorCode, "KKT_ABORT_TIMEOUT");
		assert.ok(sendAbortRes.attempt.errorMessage?.includes("не успела ответить"));
		assert.equal(/[A-Za-z]{3,}/.test(sendAbortRes.attempt.errorMessage ?? ""), false);

		const sendConnRes = await executePaymentFiscalSaga({
			organizationId: ORG_ID,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			operationType: "sell",
			idempotencyKey: randomUUID(),
			totalKopecks: 120_000,
			receiptPayloadSnapshot: { totalKopecks: 120_000 },
			transport: {
				async sendReceipt() {
					throw connErr;
				},
				async probeUnknownReceipt() {
					return { outcome: "still_pending_ambiguous" };
				},
			},
		});
		assert.equal(sendConnRes.attempt.errorCode, "KKT_TRANSPORT_AMBIGUOUS");
		assert.ok(sendConnRes.attempt.errorMessage?.includes("связаться с кассой"));
		assert.equal(/[A-Za-z]{3,}/.test(sendConnRes.attempt.errorMessage ?? ""), false);
		assert.equal(sendConnRes.attempt.errorMessage?.includes("ECONNREFUSED"), false);

		const probeThrowRes = await probeUnknownFiscalSaga({
			organizationId: ORG_ID,
			sagaAttemptId: attemptIdProbeThrow,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			transport: {
				async sendReceipt() {
					return { status: "unknown_timeout" };
				},
				async probeUnknownReceipt() {
					throw sqlErr;
				},
			} satisfies FiscalSagaTransport,
		});
		assert.equal(probeThrowRes.state, "FN_ARCHIVE_PROBED");
		assert.ok(probeThrowRes.errorMessage?.includes("Не удалось получить статус"));
		assert.equal(/SELECT|syntax|[A-Za-z]{3,}/i.test(probeThrowRes.errorMessage ?? ""), false);

		const corrConnRes = await issueCorrectionReceiptForSaga({
			organizationId: ORG_ID,
			sagaAttemptId: attemptIdCorrThrow,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			request: { correctionBasis: "self_detected" },
			transport: {
				async sendReceipt() {
					throw connErr;
				},
				async probeUnknownReceipt() {
					return { outcome: "still_pending_ambiguous" };
				},
			},
		});
		assert.equal(corrConnRes.state, "DEAD_LETTER_NEEDS_OPERATOR");
		assert.equal(corrConnRes.errorCode, "CORRECTION_TRANSPORT_ERROR");
		assert.ok(corrConnRes.errorMessage?.includes("чека коррекции"));
		assert.equal(/[A-Za-z]{3,}/.test(corrConnRes.errorMessage ?? ""), false);

		const corrTimeoutRes = await issueCorrectionReceiptForSaga({
			organizationId: ORG_ID,
			sagaAttemptId: attemptIdCorrTimeout,
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
			request: { correctionBasis: "self_detected" },
			transport: {
				async sendReceipt() {
					throw abortErr;
				},
				async probeUnknownReceipt() {
					return { outcome: "still_pending_ambiguous" };
				},
			},
		});
		assert.equal(corrTimeoutRes.errorCode, "CORRECTION_TIMEOUT");
		assert.ok(corrTimeoutRes.errorMessage?.includes("не успела ответить"));
		assert.equal(/[A-Za-z]{3,}/.test(corrTimeoutRes.errorMessage ?? ""), false);

		assert.equal(
			/[A-Za-z]{3,}/.test(mapFiscalTransportErrorToRussian("fetch failed", "send_receipt")),
			false,
		);
	});
});
