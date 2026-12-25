import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { NdflTaxService } from "../ndflTaxService.js";
import {
	buildTaxPaymentSnapshotForIssue,
	taxPaymentSnapshotTotalRub,
	taxPaymentsForIssueSnapshot,
	taxPaymentYear,
} from "../../../documents/taxPaymentSnapshot.js";
import {
	createTestGeneratedDocument,
	createTestPayment,
} from "../../../documents/testDocumentFixtures.js";
import type { GeneratedDocument, Payment } from "@dental/shared";

describe("08X Zone #9C PG18 6G — Net NDFL after Partial/Full Refunds, DMS/Bonus Exclusion & ClinicTimezone", () => {
	test("PG18 real tenant: partial refund (100k - 30k = 70k), full 100% refund (=0 + warning), DMS & bonus excluded, Vladivostok Dec 31 midnight", async () => {
		const orgId = randomUUID();
		const patientId = randomUUID();
		const clinicTz = "Asia/Vladivostok"; // UTC+10

		const fullRefundOrigId = randomUUID();
		await withTenantWriteCtx(orgId, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: orgId,
				name: "Тест Клиника НДФЛ Z9",
				inn: "2536123456",
				ogrn: "1022501234567",
				legalAddress: "г. Владивосток, ул. Светланская, д. 1",
			});
			await tx.insert(schema.clinics).values({
				organizationId: orgId,
				name: "ООО «Владивосток Денте»",
				address: "г. Владивосток, ул. Светланская, д. 1",
				timezone: clinicTz,
				legalInn: "2536123456",
			});
			await tx.insert(schema.patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Тихонов Андрей Олегович",
				birthDate: "1985-06-15",
			});

			// 1) Code 1 payment: 100 000 ₽ in March 2026 + partial cashbox refund -30 000 ₽ in April 2026 -> net 70 000 ₽
			const payCode1Id = randomUUID();
			await tx.insert(schema.payments).values([
				{
					id: payCode1Id,
					organizationId: orgId,
					patientId,
					amountKopecks: 10_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-03-15T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-1",
					taxDeductionCode: "1",
					note: "Терапевтическое лечение кариеса",
				},
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId,
					parentPaymentId: payCode1Id,
					amountKopecks: -3_000_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-04-10T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-1-REF",
					taxDeductionCode: "1",
					note: `Частичный возврат средств [ref:${payCode1Id}]`,
				},
				// 2) Full 100% refund: +50 000 ₽ marked status='refunded' + counter-row -50 000 ₽ -> MUST net to 0 without double-subtracting from other payments!
				{
					id: fullRefundOrigId,
					organizationId: orgId,
					patientId,
					amountKopecks: 5_000_000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date("2026-05-01T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-2",
					taxDeductionCode: "1",
					note: "Полностью возвращённый приём",
				},
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId,
					parentPaymentId: fullRefundOrigId,
					amountKopecks: -5_000_000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date("2026-05-02T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-2-REF",
					taxDeductionCode: "1",
					note: `Возврат средств [ref:${fullRefundOrigId}]`,
				},
				// 3) DMS insurance (MUST BE EXCLUDED per art. 219 NK RF)
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId,
					amountKopecks: 4_000_000n,
					method: "insurance",
					status: "paid",
					paidAt: new Date("2026-06-01T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-DMS",
					taxDeductionCode: "1",
					note: "Оплата по полису ДМС",
				},
				// 4) Gift certificate / bonus (MUST BE EXCLUDED per art. 219 NK RF)
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId,
					amountKopecks: 1_000_000n,
					method: "certificate",
					status: "paid",
					paidAt: new Date("2026-06-05T05:00:00Z"),
					fiscalReceiptNumber: "FD-Z9-CERT",
					taxDeductionCode: "1",
					note: "Подарочный сертификат",
				},
				// 5) New Year boundary in Vladivostok (UTC+10):
				// 2026-12-31T14:30:00Z == 2027-01-01 00:30:00 in Asia/Vladivostok -> MUST belong to 2027, NOT 2026!
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId,
					amountKopecks: 8_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-12-31T14:30:00Z"),
					fiscalReceiptNumber: "FD-Z9-NY2027",
					taxDeductionCode: "2",
					note: "Имплантация в новогоднюю ночь",
				},
			]);

			const preview2026 = await NdflTaxService.calculatePreview(
				orgId,
				patientId,
				{ taxYear: 2026 },
				tx,
			);
			// Strictly 100 000 - 30 000 = 70 000 ₽ (7 000 000 kopecks); 50k full refund did not double-subtract; DMS, certificate, and 2027 Vladivostok payment excluded
			assert.equal(preview2026.code1TotalKopecks, "7000000");
			assert.equal(preview2026.code2TotalKopecks, "0");
			assert.equal(preview2026.totalEligibleRub, 70000);
			assert.equal(preview2026.excludedDmsCount, 1);

			const preview2027 = await NdflTaxService.calculatePreview(
				orgId,
				patientId,
				{ taxYear: 2027 },
				tx,
			);
			assert.equal(preview2027.code2TotalKopecks, "8000000");
			assert.equal(preview2027.totalEligibleRub, 80000);

			// Test 100% refunded patient emits honest zero-amount warning
			const fullRefundPatientId = randomUUID();
			const fullPayId = randomUUID();
			await tx.insert(schema.patients).values({
				id: fullRefundPatientId,
				organizationId: orgId,
				fullName: "Волкова Ирина Павловна",
				birthDate: "1990-02-02",
			});
			await tx.insert(schema.payments).values([
				{
					id: fullPayId,
					organizationId: orgId,
					patientId: fullRefundPatientId,
					amountKopecks: 5_000_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-03-01T05:00:00Z"),
					fiscalReceiptNumber: "FD-FULL-1",
					taxDeductionCode: "1",
				},
				{
					id: randomUUID(),
					organizationId: orgId,
					patientId: fullRefundPatientId,
					parentPaymentId: fullPayId,
					amountKopecks: -5_000_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date("2026-03-02T05:00:00Z"),
					fiscalReceiptNumber: "FD-FULL-REF",
					taxDeductionCode: "1",
					note: `Возврат 100% [ref:${fullPayId}]`,
				},
			]);
			const previewZero = await NdflTaxService.calculatePreview(
				orgId,
				fullRefundPatientId,
				{ taxYear: 2026 },
				tx,
			);
			assert.equal(previewZero.code1TotalKopecks, "0");
			assert.equal(previewZero.totalEligibleRub, 0);
			assert.ok(
				previewZero.validationIssues.some((i) => i.field === "receipts" && i.severity === "warning"),
				"100% refunded year must produce honest warning about zero taxable payments",
			);

			// Clean up inside committed tenant transaction
			await tx.delete(schema.payments).where(eq(schema.payments.organizationId, orgId));
			await tx.delete(schema.patients).where(eq(schema.patients.organizationId, orgId));
			await tx.delete(schema.clinics).where(eq(schema.clinics.organizationId, orgId));
			await tx.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
		});
	});

	test("Corrective certificate after voiding previous cert + partial cashbox refund nets to exact 70 000 ₽ in clinicTimezone", () => {
		const voidedOldCert: GeneratedDocument = createTestGeneratedDocument({
			id: "doc-old-voided",
			organizationId: "org-1",
			patientId: "pat-1",
			kind: "tax_deduction_certificate",
			taxYear: 2026,
			status: "voided",
			taxPaymentSnapshot: {
				createdAt: "2026-04-01T10:00:00Z",
				taxYear: 2026,
				taxPayerInn: null,
				paymentIds: ["pay-100k"],
				fiscalReceiptKeys: ["FD-100K"],
				payments: [
					createTestPayment({
						id: "pay-100k",
						patientId: "pat-1",
						amountRub: 100000,
						status: "paid",
						fiscalReceiptNumber: "FD-100K",
						paidAt: "2026-03-10T10:00:00Z",
						taxDeductionCode: "1",
					}),
				],
			},
		});

		const newCorrectiveCert: GeneratedDocument = createTestGeneratedDocument({
			id: "doc-new-corrective",
			organizationId: "org-1",
			patientId: "pat-1",
			kind: "tax_deduction_certificate",
			taxYear: 2026,
			status: "draft",
			payload: null,
		});

		const payments: Payment[] = [
			createTestPayment({
				id: "pay-100k",
				patientId: "pat-1",
				amountRub: 100000,
				status: "paid",
				fiscalReceiptNumber: "FD-100K",
				paidAt: "2026-03-10T10:00:00Z",
				taxDeductionCode: "1",
			}),
			createTestPayment({
				id: "ref-30k",
				patientId: "pat-1",
				amountRub: -30000,
				status: "refunded",
				fiscalReceiptNumber: "FD-30K-REF",
				paidAt: "2026-04-15T10:00:00Z",
				taxDeductionCode: "1",
				note: "Частичный возврат [ref:pay-100k]",
			}),
			createTestPayment({
				id: "pay-bonus",
				patientId: "pat-1",
				amountRub: 5000,
				method: "certificate",
				status: "paid",
				paidAt: "2026-04-20T10:00:00Z",
				taxDeductionCode: "1",
				note: "Оплата бонусными баллами",
			}),
			createTestPayment({
				id: "pay-vladivostok-2027",
				patientId: "pat-1",
				amountRub: 25000,
				status: "paid",
				paidAt: "2026-12-31T14:30:00Z",
				taxDeductionCode: "1",
			}),
		];

		// Verify timezone-aware taxPaymentYear
		assert.equal(taxPaymentYear(payments[3]!, "Asia/Vladivostok"), 2027);
		assert.equal(taxPaymentYear(payments[3]!, "Europe/Moscow"), 2026);

		// Corrective cert after voiding previous cert re-computes exact net 70 000 ₽
		const scoped = taxPaymentsForIssueSnapshot(
			newCorrectiveCert,
			payments,
			[voidedOldCert],
			"Asia/Vladivostok",
		);
		assert.equal(scoped.length, 1);
		assert.equal(scoped[0]?.id, "pay-100k");
		assert.equal(scoped[0]?.amountRub, 70000);

		const snap = buildTaxPaymentSnapshotForIssue(
			newCorrectiveCert,
			payments,
			[voidedOldCert],
			"Asia/Vladivostok",
		);
		assert.ok(snap);
		assert.equal(taxPaymentSnapshotTotalRub(snap), 70000);
	});
});
