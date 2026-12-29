import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { withTenantWriteCtx, withTenantReadCtx } from "../../db/rls.js";
import { fiscalSagaAttempts, organizations } from "../../db/schema.js";
import { probeUnknownFiscalSaga } from "../../services/fiscal/paymentFiscalSagaService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("paymentFiscalSagaRussianErrors", 1);

describe("PaymentFiscalSaga probe error messages (clean Russian UI copy)", () => {
	let attemptIdMismatch = "";
	let attemptIdNoTransport = "";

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

			const [a1, a2] = await tx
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
				])
				.returning();
			attemptIdMismatch = a1?.id ?? "";
			attemptIdNoTransport = a2?.id ?? "";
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
});
