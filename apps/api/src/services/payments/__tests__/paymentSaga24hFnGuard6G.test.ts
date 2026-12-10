import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { dbRaw } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import { organizations, patients } from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";
import { confirmPaymentSagaTerminal, initiatePaymentSaga } from "../paymentSagaEngine.js";

describe("PaymentSagaEngine 6G — MINE-27 24h FN shift guard off-TX", () => {
	it("defers fiscalization safely (FISCAL_DEFERRED + FN_SHIFT_24H_EXPIRED) when FN shift is >= 23h55m old", async () => {
		const orgId = fixtureUuid("paymentSaga24hFnGuard6G", 1);
		const patientId = fixtureUuid("paymentSaga24hFnGuard6G", 2);
		const clientMutationId = `mut-fn24h-${randomUUID()}`;

		await purgeFixtureOrganizations([orgId]);
		try {
			await dbRaw.insert(organizations).values({
				id: orgId,
				name: "Test FN 24h Clinic",
				inn: "7707083893",
			});
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Тестов Иван Иванович",
					phone: "+79990001122",
				});
			});

			const initiated = await initiatePaymentSaga(orgId, {
				patientId,
				clientMutationId,
				operationKind: "sale",
				paymentChannel: "sbp_qr",
				amountKopecks: 150_000,
			});
			assert.equal(initiated.deduplicated, false);

			let statusCheckedCount = 0;
			const result = await confirmPaymentSagaTerminal(
				orgId,
				initiated.saga.id,
				{
					approved: true,
					rrn: "RRN-24H-GUARD-01",
					deferFiscalOnOffline: true,
				},
				{
					autoRotateExpiredShift: false,
					checkDeviceStatusFn: async () => {
						statusCheckedCount += 1;
						return {
							online: true,
							paperOk: true,
							coverClosed: true,
							fnPresent: true,
							fnFiscalized: true,
							shiftExceeded24h: true,
							shiftExpiresInMinutes: 0,
							modelName: "АТОЛ 30Ф",
							fnSerial: "9960440302145896",
							kktSerialNumber: "0010670000012345",
							lastCheckAt: new Date().toISOString(),
							latencyMs: 5,
						};
					},
				},
			);

			assert.equal(statusCheckedCount, 1);
			assert.equal(result.state, "FISCAL_DEFERRED");
			assert.ok(
				result.lastError?.includes("FN_SHIFT_24H_EXPIRED"),
				`Expected FN_SHIFT_24H_EXPIRED error, got: ${String(result.lastError)}`,
			);
			assert.ok(
				result.paymentId,
				"Payment ledger row must remain committed even when KKT shift expired",
			);
			assert.ok(
				result.fiscalQueueId,
				"Fiscal queue entry must remain enqueued for retry after Z-report",
			);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
