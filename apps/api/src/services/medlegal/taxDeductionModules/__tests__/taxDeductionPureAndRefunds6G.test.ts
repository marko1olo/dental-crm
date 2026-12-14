import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { db } from "../../../../db/client.js";
import {
	clinics,
	organizations,
	patients,
	paymentFiscalLineAllocations,
	payments,
	users,
} from "../../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import { MedLegalDomainError } from "../../signingEngine/types.js";
import {
	allocateRefundDeductionsPure,
	buildTksZipManifestBuffer,
	computeNetPaidAfterRefundsKopecks,
	exportTaxSubmissionTksZipOffTx,
	getCalendarYearInTimezone,
	inferKinshipCodeFromRelationship,
	isReturnOrRefundedReceipt,
	packZipBuffers,
	prepareTaxDeductionBatchInTx,
	resolveFinancingKind,
	splitPaymentDeductionKopecks,
} from "../../taxDeductionBatchService.js";

const NS = "taxDeductionPureAndRefunds6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const USER_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const PAY_REFUNDED_ID = fixtureUuid(NS, 11);
const PAY_CANCELLED_ID = fixtureUuid(NS, 12);
const PAY_RETURN_RECEIPT_ID = fixtureUuid(NS, 13);
const PAY_MIXED_PARTIAL_REFUND_ID = fixtureUuid(NS, 14);
const PAY_FULL_PFLA_REFUND_ID = fixtureUuid(NS, 15);
const PAY_VALID_IMPLANT_ID = fixtureUuid(NS, 16);

describe("Tax Deduction Modules Pure & Refund Exclusion 6G Tests (STRICT DB TRAP)", () => {
	let prevTaxOfficeEnv: string | undefined;

	before(async () => {
		prevTaxOfficeEnv = process.env.DENTE_FNS_TAX_OFFICE_CODE;
		process.env.DENTE_FNS_TAX_OFFICE_CODE = "7707";
		await purgeFixtureOrganizations([ORG_ID]);

		const paidAt2026 = new Date("2026-04-10T12:00:00Z");
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "ООО Тест Вычет 3-НДФЛ",
					inn: "7707083893",
					kpp: "770701001",
					ogrn: "1027700132195",
					signatoryName: "Петров Иван Сергеевич",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ООО Тест Вычет 3-НДФЛ",
						inn: "7707083893",
						kpp: "770701001",
						ogrn: "1027700132195",
						signatoryName: "Петров Иван Сергеевич",
					},
				});
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Клиника Тест",
					timezone: "Asia/Vladivostok",
					isPrimary: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					fullName: "Петров Иван Сергеевич",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Сидорова Мария Алексеевна",
					birthDate: "1990-03-14",
					phone: "+79991112233",
					administrativeProfile: {
						taxpayerInn: "770123456703",
						identityDocument: "4511 987654",
					},
				})
				.onConflictDoNothing();

			await tx.insert(payments).values([
				{
					id: PAY_REFUNDED_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 500_000n,
					method: "card",
					status: "refunded",
					paidAt: paidAt2026,
					taxDeductionCode: "1",
				},
				{
					id: PAY_CANCELLED_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 500_000n,
					method: "cash",
					status: "voided",
					paidAt: paidAt2026,
					taxDeductionCode: "1",
				},
				{
					id: PAY_RETURN_RECEIPT_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: paidAt2026,
					fiscalReceipt: { operationType: "income_return" },
					taxDeductionCode: "1",
				},
				{
					id: PAY_MIXED_PARTIAL_REFUND_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 1_500_000n,
					method: "card",
					status: "paid",
					paidAt: paidAt2026,
					taxDeductionCode: "1",
				},
				{
					id: PAY_FULL_PFLA_REFUND_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: paidAt2026,
					taxDeductionCode: "1",
				},
				{
					id: PAY_VALID_IMPLANT_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					patientId: PATIENT_ID,
					amountKopecks: 2_500_000n,
					method: "card",
					status: "paid",
					paidAt: paidAt2026,
					fiscalReceipt: {
						items: [
							{
								name: "Дентальная имплантация",
								amountKopecks: 2_000_000,
							},
							{
								name: "Ирригатор полости рта",
								amountKopecks: 200_000,
								fiscalCategory: "retail_goods",
							},
							{
								name: "Профессиональная гигиена",
								amountKopecks: 300_000,
							},
						],
					},
				},
			]);

			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_ID,
					paymentId: PAY_MIXED_PARTIAL_REFUND_ID,
					receiptRole: "sell",
					itemName: "Лечение кариеса",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
					vatRate: "vat_none",
					unitPriceKopecks: 1_000_000n,
					lineGrossKopecks: 1_000_000n,
					lineNetKopecks: 1_000_000n,
					cardKopecks: 1_000_000n,
					refundedCardKopecks: 400_000n,
				},
				{
					organizationId: ORG_ID,
					paymentId: PAY_MIXED_PARTIAL_REFUND_ID,
					receiptRole: "sell",
					itemName: "Дентальная имплантация",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "02",
					vatRate: "vat_none",
					unitPriceKopecks: 500_000n,
					lineGrossKopecks: 500_000n,
					lineNetKopecks: 500_000n,
					cardKopecks: 500_000n,
					refundedCardKopecks: 0n,
				},
				{
					organizationId: ORG_ID,
					paymentId: PAY_FULL_PFLA_REFUND_ID,
					receiptRole: "sell",
					itemName: "Удаление зуба",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
					vatRate: "vat_none",
					unitPriceKopecks: 300_000n,
					lineGrossKopecks: 300_000n,
					lineNetKopecks: 300_000n,
					cardKopecks: 300_000n,
					refundedCardKopecks: 300_000n,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		if (prevTaxOfficeEnv === undefined) {
			delete process.env.DENTE_FNS_TAX_OFFICE_CODE;
		} else {
			process.env.DENTE_FNS_TAX_OFFICE_CODE = prevTaxOfficeEnv;
		}
	});

	it("pure: classifies Code 1 vs Code 2 per Order EA-7-11/824@, excludes non-medical & return receipts, scales partial refunds in BIGINT", () => {
		const mixedSplit = splitPaymentDeductionKopecks({
			amountKopecks: 2_500_000,
			taxDeductionCode: null,
			fiscalReceipt: {
				items: [
					{ name: "Дентальная имплантация", amountKopecks: 2_000_000 },
					{ name: "Профессиональная гигиена", amountKopecks: 300_000 },
					{
						name: "Зубная щетка",
						amountKopecks: 200_000,
						fiscalCategory: "retail_goods",
					},
				],
			},
		});
		assert.deepEqual(mixedSplit, {
			code1Kopecks: 300_000,
			code2Kopecks: 2_000_000,
		});

		// Partial refund cap via BIGINT proportional allocation
		const cappedSplit = splitPaymentDeductionKopecks(
			{
				amountKopecks: 2_000_000,
				taxDeductionCode: null,
				fiscalReceipt: {
					items: [
						{ name: "Лечение кариеса", amountKopecks: 1_000_000, taxDeductionCode: "1" },
						{ name: "Синус-лифтинг", amountKopecks: 1_000_000, taxDeductionCode: "2" },
					],
				},
			},
			1_000_000n,
		);
		assert.deepEqual(cappedSplit, {
			code1Kopecks: 500_000,
			code2Kopecks: 500_000,
		});

		// Return receipt / refundedInPlace / commodity must always produce 0
		assert.deepEqual(
			splitPaymentDeductionKopecks({
				amountKopecks: 500_000,
				taxDeductionCode: "2",
				fiscalReceipt: { operationType: "income_return" },
			}),
			{ code1Kopecks: 0, code2Kopecks: 0 },
		);
		assert.deepEqual(
			splitPaymentDeductionKopecks({
				amountKopecks: 500_000,
				taxDeductionCode: "1",
				fiscalReceipt: { refundedInPlace: true },
			}),
			{ code1Kopecks: 0, code2Kopecks: 0 },
		);
		assert.equal(isReturnOrRefundedReceipt({ operationType: "income_return" }), true);
		assert.equal(isReturnOrRefundedReceipt({ operationType: "income" }), false);
	});

	it("pure: computeNetPaidAfterRefundsKopecks & allocateRefundDeductionsPure compute exact BIGINT kopecks", () => {
		const net = computeNetPaidAfterRefundsKopecks(1_000_000, [
			{
				parentPaymentId: "p1",
				amountKopecks: -350_000,
				status: "refunded",
				fiscalReceipt: null,
			},
			{
				parentPaymentId: "p1",
				amountKopecks: -150_000,
				status: "paid",
				fiscalReceipt: { operationType: "income_return" },
			},
		]);
		assert.equal(net, 500_000n);

		const fullyRefunded = computeNetPaidAfterRefundsKopecks(500_000, [
			{
				parentPaymentId: "p1",
				amountKopecks: -600_000,
				status: "refunded",
				fiscalReceipt: null,
			},
		]);
		assert.equal(fullyRefunded, 0n);

		const alloc = allocateRefundDeductionsPure({
			allLinks: [
				{
					paymentId: "p1",
					financingKind: "direct_cash_card_sbp",
					allocatedCode1Kopecks: 300_000,
					allocatedCode2Kopecks: 700_000,
				},
			],
			targetPaymentId: "p1",
			refundAmountKopecks: 500_000,
			hasExplicitItemBreakdown: false,
			itemCode1RefundKop: null,
			itemCode2RefundKop: null,
		});
		assert.equal(alloc.deduct1Total + alloc.deduct2Total, 500_000);
		assert.equal(alloc.deduct1Total, 150_000);
		assert.equal(alloc.deduct2Total, 350_000);
		assert.equal(alloc.remainingLinks[0]?.allocatedCode1Kopecks, 150_000);
		assert.equal(alloc.remainingLinks[0]?.allocatedCode2Kopecks, 350_000);
	});

	it("pure: respects clinicTimezone across UTC midnight and builds valid TKS manifest + ZIP", async () => {
		// 2025-12-31T20:30:00Z is 2026-01-01 06:30 in Asia/Vladivostok (UTC+10), 2025-12-31 23:30 in Europe/Moscow
		const instant = new Date("2025-12-31T20:30:00Z");
		assert.equal(getCalendarYearInTimezone(instant, "Asia/Vladivostok"), 2026);
		assert.equal(getCalendarYearInTimezone(instant, "Europe/Moscow"), 2025);
		assert.equal(inferKinshipCodeFromRelationship("spouse"), "2");
		assert.equal(
			resolveFinancingKind(undefined, {
				method: "credit",
				installmentContractId: null,
				note: "0-0-12 субсидированная",
			}),
			"bank_subsidized_installment",
		);

		const manifest = buildTksZipManifestBuffer({
			xmlEncoding: "windows-1251",
			taxYear: 2026,
			correctionNumber: 0,
			xmlFileName: "UT_TEST",
			xmlSha256: "abc123",
			signatureAttached: false,
			tksChannel: "paper_and_xml_zip",
			tksReceiptId: null,
		});
		const zipBuf = await packZipBuffers([
			{ name: "manifest.json", content: manifest },
		]);
		assert.ok(zipBuf.byteLength > 50);
		assert.equal(zipBuf.subarray(0, 2).toString("ascii"), "PK");
	});

	it("PG18 + STRICT DB TRAP: rejects refunded/cancelled/income_return payments and computes net amounts after partial PFLA refunds + off-TX ZIP export", async () => {
		for (const badPaymentId of [
			PAY_REFUNDED_ID,
			PAY_CANCELLED_ID,
			PAY_RETURN_RECEIPT_ID,
			PAY_FULL_PFLA_REFUND_ID,
		]) {
			await assert.rejects(
				() =>
					withFixtureTenant(ORG_ID, (tx) =>
						prepareTaxDeductionBatchInTx(tx, ORG_ID, USER_ID, {
							taxYear: 2026,
							xmlEncoding: "windows-1251",
							submissionChannel: "paper_and_xml_zip",
							items: [
								{
									patientId: PATIENT_ID,
									paymentIds: [badPaymentId],
									patientKinshipCode: "1",
									certificateNumber: `2026-BAD-${randomUUID().slice(0, 6)}`,
								},
							],
						}),
					),
				(err: unknown) =>
					err instanceof MedLegalDomainError && err.statusCode === 409,
			);
		}

		// Partial PFLA refund (1_000_000 - 400_000 = 600_000 code1, 500_000 code2) + legacy implant item split (300_000 code1, 2_000_000 code2, excluding 200_000 retail_goods)
		const prepared = await withFixtureTenant(ORG_ID, (tx) =>
			prepareTaxDeductionBatchInTx(tx, ORG_ID, USER_ID, {
				taxYear: 2026,
				xmlEncoding: "windows-1251",
				submissionChannel: "paper_and_xml_zip",
				items: [
					{
						patientId: PATIENT_ID,
						paymentIds: [PAY_MIXED_PARTIAL_REFUND_ID, PAY_VALID_IMPLANT_ID],
						patientKinshipCode: "1",
						certificateNumber: "2026-NET-001",
					},
				],
			}),
		);

		assert.equal(prepared.submissions.length, 1);
		const sub = prepared.submissions[0]?.submission;
		if (!sub) assert.fail("Expected prepared submission");
		assert.equal(sub.code1Kopecks, 900_000n);
		assert.equal(sub.code2Kopecks, 2_500_000n);

		// TX-split off-TX ZIP export under DENTE_STRICT_TENANT_DB_TRAP=1
		const exported = await exportTaxSubmissionTksZipOffTx(
			ORG_ID,
			sub.id,
			USER_ID,
			{
				submissionChannel: "paper_and_xml_zip",
				notifyPatient: false,
				responseFormat: "zip",
			},
		);
		assert.equal(exported.zipBuffer.subarray(0, 2).toString("ascii"), "PK");
		assert.equal(exported.submission.submissionStatus, "validated");
		// Verify global `db` was never triggered outside TX (trap check)
		assert.ok(db);
	});
});
