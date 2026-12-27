/**
 * invoiceMixedFiscalBuilderRefundGuard.test.ts — PG18 6G tests for
 * aggregate vs item-level monotonic refund guards in buildAndPersistMixedRefundFiscalPayloadInTx.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import {
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	visits,
} from "../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";
import { upsertClinicTaxProfileInTx } from "../taxProfileResolver.js";
import {
	buildAndPersistMixedPaymentFiscalPayloadInTx,
	buildAndPersistMixedRefundFiscalPayloadInTx,
} from "../invoiceMixedFiscalBuilder.js";

describe("invoiceMixedFiscalBuilder monotonic refund item guard (PG18 6G)", () => {
	it("enforces per-item refund guard when item-level allocations exist and rejects already-refunded item", async () => {
		const orgId = fixtureUuid("mixRefItm", 1);
		const patientId = fixtureUuid("mixRefItm", 2);
		const visitId = fixtureUuid("mixRefItm", 3);
		const invoiceId = fixtureUuid("mixRefItm", 4);
		const item1Id = fixtureUuid("mixRefItm", 5);
		const item2Id = fixtureUuid("mixRefItm", 6);
		const sellPayId = fixtureUuid("mixRefItm", 7);
		const refundPay1Id = fixtureUuid("mixRefItm", 8);
		const refundPay2Id = fixtureUuid("mixRefItm", 9);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Item Alloc Refund Clinic" });
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Тестов Иван Иванович",
					phone: "+79005551101",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					patientId,
					status: "signed",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					visitId,
					totalPriceKopecks: 1000000n,
					status: "issued",
				});
				await tx.insert(invoiceItems).values([
					{
						id: item1Id,
						organizationId: orgId,
						invoiceId,
						name: "Пломба 36",
						quantity: "1",
						unitPriceKopecks: 600000n,
						totalPriceKopecks: 600000n,
					},
					{
						id: item2Id,
						organizationId: orgId,
						invoiceId,
						name: "Гигиена",
						quantity: "1",
						unitPriceKopecks: 400000n,
						totalPriceKopecks: 400000n,
					},
				]);
				await tx.insert(payments).values([
					{
						id: sellPayId,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: 1000000n,
						method: "card",
						status: "paid",
						clientMutationId: randomUUID(),
					},
					{
						id: refundPay1Id,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: -400000n,
						method: "card",
						status: "refunded",
						clientMutationId: randomUUID(),
					},
					{
						id: refundPay2Id,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: -400000n,
						method: "card",
						status: "refunded",
						clientMutationId: randomUUID(),
					},
				]);

				await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					visitId,
					invoiceId,
					paymentId: sellPayId,
					cashierFullName: "Админ",
					totalKopecks: 1000000,
					cashKopecks: 0,
					cardKopecks: 1000000,
					sbpKopecks: 0,
					advanceKopecks: 0,
					fallbackItemName: "Оплата услуг",
				});

				// First refund of item2 succeeds and allocates only item2
				const firstRefund = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					patientName: "Тестов Иван Иванович",
					refundPaymentId: refundPay1Id,
					originalPaymentId: sellPayId,
					refundedItemIds: [item2Id],
					cashierFullName: "Админ",
					totalRefundKopecks: 400000,
					cashKopecks: 0,
					cardKopecks: 400000,
					sbpKopecks: 0,
					reasonText: "Возврат позиции 2",
					fallbackTaxationSystem: "usn_income",
				});
				assert.equal(firstRefund.ffdPayload.items.length, 1);
				assert.equal(firstRefund.ffdPayload.items[0]?.name, "Гигиена");

				// Second refund targeting the same exhausted item2Id must be rejected
				await assert.rejects(
					() =>
						buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
							organizationId: orgId,
							patientId,
							patientName: "Тестов Иван Иванович",
							refundPaymentId: refundPay2Id,
							originalPaymentId: sellPayId,
							refundedItemIds: [item2Id],
							cashierFullName: "Админ",
							totalRefundKopecks: 400000,
							cashKopecks: 0,
							cardKopecks: 400000,
							sbpKopecks: 0,
							reasonText: "Повторный возврат позиции 2",
							fallbackTaxationSystem: "usn_income",
						}),
					(err: unknown) =>
						err instanceof RangeError &&
						err.message.includes("REFUND_ITEMS_ALREADY_REFUNDED_OR_NOT_FOUND"),
				);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("allows aggregate fallback allocation refund by treatmentItem IDs once and rejects after full exhaustion", async () => {
		const orgId = fixtureUuid("mixRefAgg", 1);
		const patientId = fixtureUuid("mixRefAgg", 2);
		const visitId = fixtureUuid("mixRefAgg", 3);
		const invoiceId = fixtureUuid("mixRefAgg", 4);
		const sellPayId = fixtureUuid("mixRefAgg", 5);
		const refundPay1Id = fixtureUuid("mixRefAgg", 6);
		const refundPay2Id = fixtureUuid("mixRefAgg", 7);
		const refundPay3Id = fixtureUuid("mixRefAgg", 8);
		const externalTreatmentItemId = fixtureUuid("mixRefAgg", 9);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Agg Alloc Refund Clinic" });
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Агрегатов Пётр Сергеевич",
					phone: "+79005552202",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					patientId,
					status: "signed",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					visitId,
					totalPriceKopecks: 1000000n,
					status: "issued",
				});
				await tx.insert(payments).values([
					{
						id: sellPayId,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: 1000000n,
						method: "online",
						status: "paid",
						clientMutationId: randomUUID(),
					},
					{
						id: refundPay1Id,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: -400000n,
						method: "online",
						status: "refunded",
						clientMutationId: randomUUID(),
					},
					{
						id: refundPay2Id,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: -600000n,
						method: "online",
						status: "refunded",
						clientMutationId: randomUUID(),
					},
					{
						id: refundPay3Id,
						organizationId: orgId,
						patientId,
						visitId,
						documentId: invoiceId,
						amountKopecks: -100000n,
						method: "online",
						status: "refunded",
						clientMutationId: randomUUID(),
					},
				]);

				// No invoice_items rows -> creates single aggregate allocation with invoiceItemId = null
				await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					visitId,
					invoiceId,
					paymentId: sellPayId,
					cashierFullName: "Админ",
					totalKopecks: 1000000,
					cashKopecks: 0,
					cardKopecks: 0,
					sbpKopecks: 1000000,
					advanceKopecks: 0,
					fallbackItemName: "Оплата по визиту",
				});

				const [allocBefore] = await tx
					.select()
					.from(paymentFiscalLineAllocations)
					.where(
						and(
							eq(paymentFiscalLineAllocations.organizationId, orgId),
							eq(paymentFiscalLineAllocations.paymentId, sellPayId),
						),
					);
				assert.equal(allocBefore?.invoiceItemId, null);

				// Partial refund referencing treatmentItemId matches aggregate row
				await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					patientName: "Агрегатов Пётр Сергеевич",
					refundPaymentId: refundPay1Id,
					originalPaymentId: sellPayId,
					refundedItemIds: [externalTreatmentItemId],
					cashierFullName: "Админ",
					totalRefundKopecks: 400000,
					cashKopecks: 0,
					cardKopecks: 0,
					sbpKopecks: 400000,
					reasonText: "Частичный возврат",
					fallbackTaxationSystem: "usn_income",
				});

				// Drain remaining 600000
				await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					patientName: "Агрегатов Пётр Сергеевич",
					refundPaymentId: refundPay2Id,
					originalPaymentId: sellPayId,
					cashierFullName: "Админ",
					totalRefundKopecks: 600000,
					cashKopecks: 0,
					cardKopecks: 0,
					sbpKopecks: 600000,
					reasonText: "Остаток возврата",
					fallbackTaxationSystem: "usn_income",
				});

				// Subsequent item refund must still reject once aggregate allocation is exhausted
				await assert.rejects(
					() =>
						buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
							organizationId: orgId,
							patientId,
							patientName: "Агрегатов Пётр Сергеевич",
							refundPaymentId: refundPay3Id,
							originalPaymentId: sellPayId,
							refundedItemIds: [externalTreatmentItemId],
							cashierFullName: "Админ",
							totalRefundKopecks: 100000,
							cashKopecks: 0,
							cardKopecks: 0,
							sbpKopecks: 100000,
							reasonText: "Сверх возврат",
							fallbackTaxationSystem: "usn_income",
						}),
					(err: unknown) =>
						err instanceof RangeError &&
						err.message.includes("REFUND_ITEMS_ALREADY_REFUNDED_OR_NOT_FOUND"),
				);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("W5: fallback refund ignores spoofed fallbackTaxationSystem and uses OSN + vat_20 from clinic_tax_profiles", async () => {
		const orgId = fixtureUuid("mixRefOsn", 1);
		const patientId = fixtureUuid("mixRefOsn", 2);
		const refundPayId = fixtureUuid("mixRefOsn", 3);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "OSN Fallback Refund Clinic" });
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Налогов Олег Сергеевич",
					phone: "+79005553303",
				});
				await upsertClinicTaxProfileInTx(tx, orgId, {
					taxSystem: "osn",
					usnVatRegime: "standard_10_20",
					medicalVatExempt: false,
					retailDefaultVatRate: "vat_20",
					effectiveFrom: "2020-01-01",
				});
				await tx.insert(payments).values({
					id: refundPayId,
					organizationId: orgId,
					patientId,
					amountKopecks: -300000n,
					method: "card",
					status: "refunded",
					clientMutationId: randomUUID(),
				});

				const refundRes = await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
					organizationId: orgId,
					patientId,
					patientName: "Налогов Олег Сергеевич",
					refundPaymentId: refundPayId,
					originalPaymentId: null,
					cashierFullName: "Админ",
					totalRefundKopecks: 300000,
					cashKopecks: 0,
					cardKopecks: 300000,
					sbpKopecks: 0,
					reasonText: "Возврат без привязки к позиции",
					fallbackTaxationSystem: "usn_income",
				});
				assert.equal(refundRes.ffdPayload.tag1055_taxationSystem, 1);
				assert.equal(refundRes.ffdPayload.items[0]?.tag1199_vatRate, 1);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
