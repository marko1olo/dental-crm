/**
 * Batch207 P0:
 * 1) normalizeTaxDeductionCode ("02" | "2" | "code_2_expensive_treatment") & bigint overflow guard
 *    in hamiltonFiscalAdapter.ts (re-exported via @dental/shared & @dental/shared/fiscal).
 * 2) Non-family KND 1151156 preview (NdflTaxService.calculatePreview) reads PFLA
 *    (payment_fiscal_line_allocations) for mixed receipts, partial/full/cross-year refunds,
 *    orphan sell_return rows, raw Code 2 tokens, and explicit isMedicalTaxDeductible=false
 *    under real PG18 FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS).
 * 3) toSafeKopecksNumber overflow guards (RangeError on MAX_SAFE_INTEGER + 1n) in
 *    familyPriceGuard, familyRefundOperation, familySpendAuthorization, and familyWalletFacade.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	computeKnd1151156MedicalBaseFromAllocations,
	generateUuidV7,
	normalizeTaxDeductionCode,
} from "@dental/shared";
import {
	computeKnd1151156MedicalBaseFromAllocations as fiscalComputeKnd,
	normalizeTaxDeductionCode as fiscalNormalizeTaxCode,
} from "@dental/shared/fiscal";
import { eq } from "drizzle-orm";
import {
	cashBoxes,
	familyGroups,
	generatedDocuments,
	invoiceItems,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	paymentFiscalLineAllocations,
	payments,
	serviceCatalogItems,
} from "../../db/schema.js";
import { NdflTaxService } from "../../services/documents/ndflTaxService.js";
import { FamilyWalletError } from "../../services/familyWallet/familyWalletTypes.js";
import { verifyServicePriceIntegrity } from "../../services/familyWallet/modules/familyPriceGuard.js";
import { processFamilyRefund } from "../../services/familyWallet/modules/familyRefundOperation.js";
import { verifyFamilySpendAuthorization } from "../../services/familyWallet/modules/familySpendAuthorization.js";
import { FamilyWalletService } from "../../services/familyWallet/modules/familyWalletFacade.js";
import {
	buildAndPersistMixedPaymentFiscalPayloadInTx,
	buildAndPersistMixedRefundFiscalPayloadInTx,
} from "../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch207HamiltonCode2AndFamilySafeNum6G";
const OVERFLOW_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER) + 1n;

const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const PAT_A1_BRUSH_REF = fixtureUuid(NS, 11);
const PAT_A2_MED_REF = fixtureUuid(NS, 12);
const PAT_A3_MIXED_C2 = fixtureUuid(NS, 13);
const PAT_A4_CROSS_YEAR = fixtureUuid(NS, 14);
const PAT_A5_RAW_TOKENS = fixtureUuid(NS, 15);
const PAT_A6_ORPHAN_RET = fixtureUuid(NS, 16);
const PAT_A7_FULL_REF = fixtureUuid(NS, 17);
const PAT_B_ISOLATED = fixtureUuid(NS, 19);

const INV_A1_ID = fixtureUuid(NS, 31);
const ITEM_A1_MED = fixtureUuid(NS, 32);
const ITEM_A1_BRUSH = fixtureUuid(NS, 33);
const PAY_A1_SELL = fixtureUuid(NS, 34);
const PAY_A1_REF_BRUSH = fixtureUuid(NS, 35);

const INV_A2_ID = fixtureUuid(NS, 41);
const ITEM_A2_MED = fixtureUuid(NS, 42);
const ITEM_A2_BRUSH = fixtureUuid(NS, 43);
const PAY_A2_SELL = fixtureUuid(NS, 44);
const PAY_A2_REF_MED = fixtureUuid(NS, 45);

const INV_A3_ID = fixtureUuid(NS, 51);
const ITEM_A3_C1 = fixtureUuid(NS, 52);
const ITEM_A3_C2 = fixtureUuid(NS, 53);
const ITEM_A3_BRUSH = fixtureUuid(NS, 54);
const PAY_A3_SELL = fixtureUuid(NS, 55);
const PAY_A3_REF_C2 = fixtureUuid(NS, 56);

const INV_A4_ID = fixtureUuid(NS, 61);
const ITEM_A4_MED = fixtureUuid(NS, 62);
const ITEM_A4_BRUSH = fixtureUuid(NS, 63);
const PAY_A4_SELL_2025 = fixtureUuid(NS, 64);
const PAY_A4_REF_2026 = fixtureUuid(NS, 65);
const PAY_A4_SELL_2026 = fixtureUuid(NS, 66);

const PAY_A5_RAW_2 = fixtureUuid(NS, 71);
const PAY_A5_RAW_LONG = fixtureUuid(NS, 72);
const PAY_A5_EXPLICIT_NONMED = fixtureUuid(NS, 73);

const PAY_A6_SELL_NO_PFLA = fixtureUuid(NS, 81);
const PAY_A6_ORPHAN_RET = fixtureUuid(NS, 82);

const PAY_A7_SELL_FULL = fixtureUuid(NS, 85);
const PAY_A7_REF_FULL = fixtureUuid(NS, 86);
const PAY_A7_UNRELATED = fixtureUuid(NS, 87);

const FAM_ID = fixtureUuid(NS, 100);
const FAM_OK_ID = fixtureUuid(NS, 107);
const FAM_HEAD_ID = fixtureUuid(NS, 101);
const FAM_SPOUSE_ID = fixtureUuid(NS, 102);
const SVC_OVERFLOW_ID = fixtureUuid(NS, 103);
const SVC_ZERO_ID = fixtureUuid(NS, 104);
const BOX_OVERFLOW_ID = fixtureUuid(NS, 105);
const PAY_EXISTING_OVERFLOW_ID = fixtureUuid(NS, 106);
const MUT_EXISTING_OVERFLOW = `b207-existing-overflow-${NS}`;
const OVERFLOW_BOX = OVERFLOW_KOPECKS + 100n;
const OVERFLOW_EXISTING_PAY = OVERFLOW_KOPECKS + 200n;

const RLS_SELECT_TABLES = [
	"organizations",
	"clinics",
	"clinic_settings_v2",
	"patients",
	"patient_invoices",
	"treatment_items",
	"payments",
	"generated_documents",
	"country_fiscal_codes",
	"payment_fiscal_line_allocations",
	"family_groups",
	"patient_relationships",
	"advance_deposit_taggings",
	"visits",
] as const;

describe("Batch207 P0: Hamilton Code 2 SSOT, NdflTaxService PFLA & FamilyWallet SafeNum", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const date2025 = new Date("2025-05-10T10:00:00.000Z");
		const date2026 = new Date("2026-02-15T10:00:00.000Z");

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "ООО Тестовая Клиника 207",
				inn: "7702070001",
				kpp: "770201001",
				ogrn: "1027700207001",
				legalAddress: "г. Москва, ул. Тестовая, д. 207",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_A_ID, {
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-01",
			});

			await tx.insert(patients).values([
				{ id: PAT_A1_BRUSH_REF, organizationId: ORG_A_ID, fullName: "Тестова Анна Ивановна", birthDate: "1990-01-10", phone: "+79992070001" },
				{ id: PAT_A2_MED_REF, organizationId: ORG_A_ID, fullName: "Тестов Борис Петрович", birthDate: "1986-03-14", phone: "+79992070002" },
				{ id: PAT_A3_MIXED_C2, organizationId: ORG_A_ID, fullName: "Тестов Виктор Олегович", birthDate: "1978-07-22", phone: "+79992070003" },
				{ id: PAT_A4_CROSS_YEAR, organizationId: ORG_A_ID, fullName: "Тестова Галина Львовна", birthDate: "1982-11-05", phone: "+79992070004" },
				{ id: PAT_A5_RAW_TOKENS, organizationId: ORG_A_ID, fullName: "Тестов Денис Игоревич", birthDate: "1984-09-18", phone: "+79992070005" },
				{ id: PAT_A6_ORPHAN_RET, organizationId: ORG_A_ID, fullName: "Тестова Елена Юрьевна", birthDate: "1975-02-27", phone: "+79992070006" },
				{ id: PAT_A7_FULL_REF, organizationId: ORG_A_ID, fullName: "Тестов Игорь Павлович", birthDate: "1991-06-09", phone: "+79992070007" },
				{ id: FAM_HEAD_ID, organizationId: ORG_A_ID, fullName: "Кошельков Артём Сергеевич", birthDate: "1985-05-01", phone: "+79992070010" },
				{ id: FAM_SPOUSE_ID, organizationId: ORG_A_ID, fullName: "Кошелькова Ирина Андреевна", birthDate: "1988-08-12", phone: "+79992070011" },
			]);

			// A1: 10 000 RUB med + 2 000 RUB brush; refund brush only + matching doc refund statement -> MUST stay 10 000 RUB
			await tx.insert(patientInvoices).values({
				id: INV_A1_ID,
				organizationId: ORG_A_ID,
				patientId: PAT_A1_BRUSH_REF,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A1_MED,
					organizationId: ORG_A_ID,
					invoiceId: INV_A1_ID,
					name: "Лечение кариеса зуба 16",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A1_BRUSH,
					organizationId: ORG_A_ID,
					invoiceId: INV_A1_ID,
					name: "Зубная щётка электрическая",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A1_SELL,
				organizationId: ORG_A_ID,
				patientId: PAT_A1_BRUSH_REF,
				invoiceId: INV_A1_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Смешанный чек A1",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: PAT_A1_BRUSH_REF,
				invoiceId: INV_A1_ID,
				paymentId: PAY_A1_SELL,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A1",
			});
			await tx.insert(payments).values({
				id: PAY_A1_REF_BRUSH,
				organizationId: ORG_A_ID,
				patientId: PAT_A1_BRUSH_REF,
				invoiceId: INV_A1_ID,
				parentPaymentId: PAY_A1_SELL,
				amountKopecks: -200_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A1_BRUSH] },
				note: "Возврат позиции по чеку",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A1_REF_BRUSH,
				originalPaymentId: PAY_A1_SELL,
				refundedItemIds: [ITEM_A1_BRUSH],
				patientId: PAT_A1_BRUSH_REF,
				patientName: "Тестова Анна Ивановна",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 200_000,
				cashKopecks: 0,
				cardKopecks: 200_000,
				sbpKopecks: 0,
				reasonText: "Возврат щётки",
			});
			await tx.insert(generatedDocuments).values({
				organizationId: ORG_A_ID,
				patientId: PAT_A1_BRUSH_REF,
				kind: "payment_refund_correction_request",
				title: "Заявление на возврат щётки",
				status: "issued",
				payload: {
					paymentRefundCorrection: {
						selectedPaymentIds: [PAY_A1_SELL],
						amountRub: 2000,
					},
				},
			});

			// A2: 10 000 RUB med + 2 000 RUB brush; refund 3 000 RUB of med -> MUST be EXACT 7 000 RUB (not 7 500)
			await tx.insert(patientInvoices).values({
				id: INV_A2_ID,
				organizationId: ORG_A_ID,
				patientId: PAT_A2_MED_REF,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A2_MED,
					organizationId: ORG_A_ID,
					invoiceId: INV_A2_ID,
					name: "Терапия зуба 26",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A2_BRUSH,
					organizationId: ORG_A_ID,
					invoiceId: INV_A2_ID,
					name: "Зубная щётка звуковая",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A2_SELL,
				organizationId: ORG_A_ID,
				patientId: PAT_A2_MED_REF,
				invoiceId: INV_A2_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Смешанный чек A2",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: PAT_A2_MED_REF,
				invoiceId: INV_A2_ID,
				paymentId: PAY_A2_SELL,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A2",
			});
			await tx.insert(payments).values({
				id: PAY_A2_REF_MED,
				organizationId: ORG_A_ID,
				patientId: PAT_A2_MED_REF,
				invoiceId: INV_A2_ID,
				parentPaymentId: PAY_A2_SELL,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A2_MED] },
				note: "Частичный возврат терапии",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A2_REF_MED,
				originalPaymentId: PAY_A2_SELL,
				refundedItemIds: [ITEM_A2_MED],
				patientId: PAT_A2_MED_REF,
				patientName: "Тестов Борис Петрович",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Частичный возврат услуги",
			});

			// A3: Code 01 (5 000 RUB) + Code 02 (10 000 RUB) + brush (2 000 RUB); refund 3 000 RUB of Code 02
			await tx.insert(patientInvoices).values({
				id: INV_A3_ID,
				organizationId: ORG_A_ID,
				patientId: PAT_A3_MIXED_C2,
				status: "partially_refunded",
				totalPriceKopecks: 1_700_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A3_C1,
					organizationId: ORG_A_ID,
					invoiceId: INV_A3_ID,
					name: "Профессиональная гигиена",
					quantity: "1",
					unitPriceKopecks: 500_000n,
					totalPriceKopecks: 500_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A3_C2,
					organizationId: ORG_A_ID,
					invoiceId: INV_A3_ID,
					name: "Дентальная имплантация",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "02",
				},
				{
					id: ITEM_A3_BRUSH,
					organizationId: ORG_A_ID,
					invoiceId: INV_A3_ID,
					name: "Ирригатор портативный",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A3_SELL,
				organizationId: ORG_A_ID,
				patientId: PAT_A3_MIXED_C2,
				invoiceId: INV_A3_ID,
				amountKopecks: 1_700_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Смешанный чек A3",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: PAT_A3_MIXED_C2,
				invoiceId: INV_A3_ID,
				paymentId: PAY_A3_SELL,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_700_000,
				cashKopecks: 0,
				cardKopecks: 1_700_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A3",
			});
			await tx.insert(payments).values({
				id: PAY_A3_REF_C2,
				organizationId: ORG_A_ID,
				patientId: PAT_A3_MIXED_C2,
				invoiceId: INV_A3_ID,
				parentPaymentId: PAY_A3_SELL,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A3_C2] },
				note: "Частичный возврат имплантации",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A3_REF_C2,
				originalPaymentId: PAY_A3_SELL,
				refundedItemIds: [ITEM_A3_C2],
				patientId: PAT_A3_MIXED_C2,
				patientName: "Тестов Виктор Олегович",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Возврат части кода 02",
			});

			// A4: Cross-year partial refund (2025 sell 10k med + 2k brush; 2026 refund 3k med; 2026 unrelated 8k med)
			await tx.insert(patientInvoices).values({
				id: INV_A4_ID,
				organizationId: ORG_A_ID,
				patientId: PAT_A4_CROSS_YEAR,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A4_MED,
					organizationId: ORG_A_ID,
					invoiceId: INV_A4_ID,
					name: "Лечение зуба 36",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A4_BRUSH,
					organizationId: ORG_A_ID,
					invoiceId: INV_A4_ID,
					name: "Зубная щётка ортодонтическая",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A4_SELL_2025,
				organizationId: ORG_A_ID,
				patientId: PAT_A4_CROSS_YEAR,
				invoiceId: INV_A4_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Смешанный чек A4 (2025)",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: PAT_A4_CROSS_YEAR,
				invoiceId: INV_A4_ID,
				paymentId: PAY_A4_SELL_2025,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A4",
			});
			await tx.insert(payments).values({
				id: PAY_A4_REF_2026,
				organizationId: ORG_A_ID,
				patientId: PAT_A4_CROSS_YEAR,
				invoiceId: INV_A4_ID,
				parentPaymentId: PAY_A4_SELL_2025,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2026,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A4_MED] },
				note: "Возврат 2026 за 2025",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A4_REF_2026,
				originalPaymentId: PAY_A4_SELL_2025,
				refundedItemIds: [ITEM_A4_MED],
				patientId: PAT_A4_CROSS_YEAR,
				patientName: "Тестова Галина Львовна",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Возврат в следующем году",
			});
			await tx.insert(payments).values({
				id: PAY_A4_SELL_2026,
				organizationId: ORG_A_ID,
				patientId: PAT_A4_CROSS_YEAR,
				amountKopecks: 800_000n,
				method: "card",
				status: "paid",
				paidAt: date2026,
				note: "Профилактический приём 2026",
				clientMutationId: generateUuidV7(),
			});

			// A5: Raw Code 2 tokens ("2" and "code_2_expensive_treatment") + explicit isMedicalTaxDeductible=false
			await tx.insert(payments).values([
				{
					id: PAY_A5_RAW_2,
					organizationId: ORG_A_ID,
					patientId: PAT_A5_RAW_TOKENS,
					amountKopecks: 900_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Сложное вмешательство (код 2)",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A5_RAW_LONG,
					organizationId: ORG_A_ID,
					patientId: PAT_A5_RAW_TOKENS,
					amountKopecks: 600_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Реконструкция (code_2_expensive_treatment)",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A5_EXPLICIT_NONMED,
					organizationId: ORG_A_ID,
					patientId: PAT_A5_RAW_TOKENS,
					amountKopecks: 400_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Позиция с явным флагом не-вычета",
					clientMutationId: generateUuidV7(),
				},
			]);
			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_A5_RAW_2,
					receiptRole: "sell",
					itemName: "Процедура повышенной сложности А",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "2",
					vatRate: "vat_none",
					unitPriceKopecks: 900_000n,
					lineGrossKopecks: 900_000n,
					lineNetKopecks: 900_000n,
					cardKopecks: 900_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_A5_RAW_LONG,
					receiptRole: "sell",
					itemName: "Процедура повышенной сложности Б",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
					vatRate: "vat_none",
					unitPriceKopecks: 600_000n,
					lineGrossKopecks: 600_000n,
					lineNetKopecks: 600_000n,
					cardKopecks: 600_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_A5_EXPLICIT_NONMED,
					receiptRole: "sell",
					itemName: "Специальная позиция без метки товара",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: false,
					taxDeductionCode: null,
					vatRate: "vat_none",
					unitPriceKopecks: 400_000n,
					lineGrossKopecks: 400_000n,
					lineNetKopecks: 400_000n,
					cardKopecks: 400_000n,
				},
			]);

			// A6: Orphan sell_return PFLA (no parentPaymentId) with retail + Code 02 rows
			await tx.insert(payments).values([
				{
					id: PAY_A6_SELL_NO_PFLA,
					organizationId: ORG_A_ID,
					patientId: PAT_A6_ORPHAN_RET,
					amountKopecks: 1_500_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					taxDeductionCode: "2",
					note: "Реконструктивная операция",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A6_ORPHAN_RET,
					organizationId: ORG_A_ID,
					patientId: PAT_A6_ORPHAN_RET,
					amountKopecks: -500_000n,
					method: "card",
					status: "refunded",
					paidAt: date2025,
					note: "Возврат без ссылки на родителя",
					clientMutationId: generateUuidV7(),
				},
			]);
			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_A6_ORPHAN_RET,
					receiptRole: "sell_return",
					itemName: "Зубная паста",
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
					taxDeductionCode: null,
					vatRate: "vat_none",
					unitPriceKopecks: 200_000n,
					lineGrossKopecks: 200_000n,
					lineNetKopecks: 200_000n,
					cardKopecks: 200_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_A6_ORPHAN_RET,
					receiptRole: "sell_return",
					itemName: "Костная пластика",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "2",
					vatRate: "vat_none",
					unitPriceKopecks: 300_000n,
					lineGrossKopecks: 300_000n,
					lineNetKopecks: 300_000n,
					cardKopecks: 300_000n,
				},
			]);

			// A7: Full 100% refund of 12k mixed receipt alongside unrelated 5k paid receipt
			await tx.insert(payments).values([
				{
					id: PAY_A7_SELL_FULL,
					organizationId: ORG_A_ID,
					patientId: PAT_A7_FULL_REF,
					amountKopecks: 1_200_000n,
					method: "card",
					status: "refunded",
					paidAt: date2025,
					fiscalReceipt: { refundedInPlace: true },
					note: "Полный возврат A7",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A7_REF_FULL,
					organizationId: ORG_A_ID,
					patientId: PAT_A7_FULL_REF,
					parentPaymentId: PAY_A7_SELL_FULL,
					amountKopecks: -1_200_000n,
					method: "card",
					status: "refunded",
					paidAt: date2025,
					fiscalReceipt: { operationType: "income_return" },
					note: "Контр-строка полного возврата",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A7_UNRELATED,
					organizationId: ORG_A_ID,
					patientId: PAT_A7_FULL_REF,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					note: "Осмотр профилактический",
					clientMutationId: generateUuidV7(),
				},
			]);

			// Family wallet overflow fixtures in PG18 BIGINT columns
			await tx.insert(familyGroups).values([
				{
					id: FAM_ID,
					organizationId: ORG_A_ID,
					name: "Семья Тест 207",
					headPatientId: FAM_HEAD_ID,
					primaryPatientId: FAM_HEAD_ID,
					balance: "0.00",
					balanceKopecks: OVERFLOW_KOPECKS,
				},
				{
					id: FAM_OK_ID,
					organizationId: ORG_A_ID,
					name: "Семья Тест 207 OK",
					headPatientId: FAM_HEAD_ID,
					primaryPatientId: FAM_HEAD_ID,
					balance: "0.00",
					balanceKopecks: 500_000n,
				},
			]);
			await tx.update(patients).set({ familyGroupId: FAM_ID }).where(eq(patients.id, FAM_HEAD_ID));
			await tx.update(patients).set({ familyGroupId: FAM_ID }).where(eq(patients.id, FAM_SPOUSE_ID));
			await tx.insert(patientRelationships).values({
				organizationId: ORG_A_ID,
				patientId: FAM_HEAD_ID,
				relatedPatientId: FAM_SPOUSE_ID,
				relationshipType: "spouse",
				canSpendFamilyWallet: true,
				spendLimitKopecks: OVERFLOW_KOPECKS,
			});
			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_OVERFLOW_ID,
					organizationId: ORG_A_ID,
					code: "B207-OVF",
					title: "Услуга overflow",
					priceKopecks: OVERFLOW_KOPECKS,
					basePriceKopecks: OVERFLOW_KOPECKS,
				},
				{
					id: SVC_ZERO_ID,
					organizationId: ORG_A_ID,
					code: "B207-ZERO",
					title: "Услуга нулевая цена",
					priceKopecks: 0n,
					basePriceKopecks: 0n,
				},
			]);
			await tx.insert(cashBoxes).values({
				id: BOX_OVERFLOW_ID,
				organizationId: ORG_A_ID,
				name: "Касса overflow",
				type: "main",
				balanceKopecks: OVERFLOW_BOX,
			});
			await tx.insert(payments).values({
				id: PAY_EXISTING_OVERFLOW_ID,
				organizationId: ORG_A_ID,
				patientId: FAM_HEAD_ID,
				amountKopecks: -OVERFLOW_EXISTING_PAY,
				method: "cash",
				status: "refunded",
				paidAt: date2025,
				clientMutationId: MUT_EXISTING_OVERFLOW,
				note: "Existing overflow refund",
			});
		});

		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "ООО Чужая Клиника 207",
				inn: "7702070002",
				kpp: "770201001",
				ogrn: "1027700207002",
			});
			await tx.insert(patients).values({
				id: PAT_B_ISOLATED,
				organizationId: ORG_B_ID,
				fullName: "Чужой Пациент Организации Б",
				birthDate: "1992-01-01",
				phone: "+79992070099",
			});
			const payBId = fixtureUuid(NS, 99);
			await tx.insert(payments).values({
				id: payBId,
				organizationId: ORG_B_ID,
				patientId: PAT_B_ISOLATED,
				amountKopecks: 5_000_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				taxDeductionCode: "2",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(paymentFiscalLineAllocations).values({
				organizationId: ORG_B_ID,
				paymentId: payBId,
				receiptRole: "sell",
				itemName: "Чужая операция",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "2",
				vatRate: "vat_none",
				unitPriceKopecks: 5_000_000n,
				lineGrossKopecks: 5_000_000n,
				lineNetKopecks: 5_000_000n,
				cardKopecks: 5_000_000n,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	it("1. normalizeTaxDeductionCode & computeKnd1151156MedicalBaseFromAllocations handle 02/2/code_2_expensive_treatment, retail exclusion, sell_return skip, and bigint overflow", () => {
		assert.strictEqual(normalizeTaxDeductionCode, fiscalNormalizeTaxCode);
		assert.strictEqual(computeKnd1151156MedicalBaseFromAllocations, fiscalComputeKnd);

		assert.equal(normalizeTaxDeductionCode("02"), "02");
		assert.equal(normalizeTaxDeductionCode("2"), "02");
		assert.equal(normalizeTaxDeductionCode(" 2 "), "02");
		assert.equal(normalizeTaxDeductionCode("code_2_expensive_treatment"), "02");
		assert.equal(normalizeTaxDeductionCode("01"), "01");
		assert.equal(normalizeTaxDeductionCode("1"), "01");
		assert.equal(normalizeTaxDeductionCode("code_1_standard"), "01");
		assert.equal(normalizeTaxDeductionCode(null), null);
		assert.equal(normalizeTaxDeductionCode(""), null);
		assert.equal(normalizeTaxDeductionCode("unknown_code"), null);

		const res = computeKnd1151156MedicalBaseFromAllocations([
			{
				receiptRole: "sell",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "2",
				lineNetKopecks: 400_000n,
				refundedCashKopecks: 0n,
				refundedCardKopecks: 100_000n,
				refundedSbpKopecks: 0n,
				refundedAdvanceKopecks: 0n,
				refundedCreditKopecks: 0n,
			},
			{
				receiptRole: "sell_correction",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "code_2_expensive_treatment",
				lineNetKopecks: 200_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
			{
				receiptRole: "sell",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "02",
				lineNetKopecks: 100_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
			{
				receiptRole: "sell",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "1",
				lineNetKopecks: 250_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
			{
				receiptRole: "sell",
				fiscalCategory: "retail_goods",
				isMedicalTaxDeductible: false,
				taxDeductionCode: "2",
				lineNetKopecks: 90_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
			{
				receiptRole: "sell_return",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "2",
				lineNetKopecks: 500_000,
				refundedCashKopecks: 0,
				refundedCardKopecks: 0,
				refundedSbpKopecks: 0,
				refundedAdvanceKopecks: 0,
				refundedCreditKopecks: 0,
			},
		]);

		assert.deepEqual(res, {
			totalMedicalKopecks: 850_000,
			standardCode01Kopecks: 250_000,
			expensiveCode02Kopecks: 600_000,
			excludedRetailKopecks: 90_000,
		});

		assert.throws(
			() =>
				computeKnd1151156MedicalBaseFromAllocations([
					{
						receiptRole: "sell",
						fiscalCategory: "medical_service",
						isMedicalTaxDeductible: true,
						taxDeductionCode: "02",
						lineNetKopecks: OVERFLOW_KOPECKS,
						refundedCashKopecks: 0n,
						refundedCardKopecks: 0n,
						refundedSbpKopecks: 0n,
						refundedAdvanceKopecks: 0n,
						refundedCreditKopecks: 0n,
					},
				]),
			RangeError,
		);
	});

	it("2. NdflTaxService.calculatePreview honors PFLA partial/full/cross-year refunds, orphan sell_return, raw Code 2 tokens, and FORCE RLS", async () => {
		const results = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: RLS_SELECT_TABLES },
			async (tx) => {
				const a1 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A1_BRUSH_REF, { taxYear: 2025 }, tx);
				const a2 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A2_MED_REF, { taxYear: 2025 }, tx);
				const a3 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A3_MIXED_C2, { taxYear: 2025 }, tx);
				const a4y2025 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A4_CROSS_YEAR, { taxYear: 2025 }, tx);
				const a4y2026 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A4_CROSS_YEAR, { taxYear: 2026 }, tx);
				const a5 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A5_RAW_TOKENS, { taxYear: 2025 }, tx);
				const a6 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A6_ORPHAN_RET, { taxYear: 2025 }, tx);
				const a7 = await NdflTaxService.calculatePreview(ORG_A_ID, PAT_A7_FULL_REF, { taxYear: 2025 }, tx);
				let crossTenantFound = true;
				try {
					await NdflTaxService.calculatePreview(ORG_A_ID, PAT_B_ISOLATED, { taxYear: 2025 }, tx);
				} catch {
					crossTenantFound = false;
				}
				return { a1, a2, a3, a4y2025, a4y2026, a5, a6, a7, crossTenantFound };
			},
		);

		// A1: brush refund excluded & matching doc refund_statement NOT double-subtracted -> exact 10 000 RUB
		assert.equal(results.a1.code1TotalKopecks, "1000000");
		assert.equal(results.a1.code2TotalKopecks, "0");
		assert.equal(results.a1.totalEligibleRub, 10000);

		// A2: partial med refund on mixed receipt -> exact 7 000 RUB (not 7 500)
		assert.equal(results.a2.code1TotalKopecks, "700000");
		assert.equal(results.a2.code2TotalKopecks, "0");
		assert.equal(results.a2.excludedNonMedicalGoodsRub, 2000);

		// A3: partial Code 02 refund must reduce Code 02 ONLY (Code 01 = 5k, Code 02 = 7k)
		assert.equal(results.a3.code1TotalKopecks, "500000");
		assert.equal(results.a3.code2TotalKopecks, "700000");
		assert.equal(results.a3.excludedNonMedicalGoodsRub, 2000);

		// A4: cross-year partial refund applied to 2025 sell PFLA, NOT subtracted from 2026
		assert.equal(results.a4y2025.code1TotalKopecks, "700000");
		assert.equal(results.a4y2026.code1TotalKopecks, "800000");

		// A5: raw "2" (9k) + "code_2_expensive_treatment" (6k) -> Code 02 = 15k; isMedicalTaxDeductible=false (4k) excluded
		assert.equal(results.a5.code1TotalKopecks, "0");
		assert.equal(results.a5.code2TotalKopecks, "1500000");
		assert.equal(results.a5.excludedNonMedicalGoodsRub, 4000);
		assert.equal(results.a5.excludedNonMedicalCount, 1);

		// A6: orphan sell_return PFLA (2k retail ignored, 3k Code 02 subtracted from 15k)
		assert.equal(results.a6.code1TotalKopecks, "0");
		assert.equal(results.a6.code2TotalKopecks, "1200000");

		// A7: full refund (via DB parent_payment_id, no [ref:...]) must NOT double-subtract unrelated 5k payment
		assert.equal(results.a7.code1TotalKopecks, "500000");
		assert.equal(results.a7.code2TotalKopecks, "0");

		// Cross-tenant FORCE RLS check
		assert.equal(results.crossTenantFound, false);
	});

	it("3. familyWallet/modules/* throw RangeError on bigint overflow via toSafeKopecksNumber while preserving 0/null contracts", async () => {
		const facade = new FamilyWalletService();

		// familyPriceGuard: catalog price overflow -> RangeError; 0n price -> PRICE_SPOOFING_DETECTED
		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await assert.rejects(
				() =>
					verifyServicePriceIntegrity({
						tx,
						organizationId: ORG_A_ID,
						debitParams: {
							organizationId: ORG_A_ID,
							familyGroupId: FAM_ID,
							patientId: FAM_HEAD_ID,
							amountRub: 100,
							serviceId: SVC_OVERFLOW_ID,
							clientMutationId: generateUuidV7(),
						},
						debitKopecks: 10000,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					verifyServicePriceIntegrity({
						tx,
						organizationId: ORG_A_ID,
						debitParams: {
							organizationId: ORG_A_ID,
							familyGroupId: FAM_ID,
							patientId: FAM_HEAD_ID,
							amountRub: 1,
							serviceId: SVC_ZERO_ID,
							clientMutationId: generateUuidV7(),
						},
						debitKopecks: 100,
					}),
				(err: unknown) => err instanceof FamilyWalletError && err.code === "PRICE_SPOOFING_DETECTED",
			);

			// familySpendAuthorization: overflow balance & overflow spendLimitKopecks -> RangeError
			await assert.rejects(
				() =>
					verifyFamilySpendAuthorization({
						tx,
						organizationId: ORG_A_ID,
						family: {
							id: FAM_ID,
							organizationId: ORG_A_ID,
							name: "Семья Тест 207",
							groupName: "",
							headPatientId: FAM_HEAD_ID,
							primaryPatientId: FAM_HEAD_ID,
							balance: "0.00",
							balanceKopecks: OVERFLOW_KOPECKS,
							createdAt: new Date(),
							updatedAt: new Date(),
						},
						patientId: FAM_HEAD_ID,
						debitKopecks: 100,
					}),
				RangeError,
			);

			await assert.rejects(
				() =>
					verifyFamilySpendAuthorization({
						tx,
						organizationId: ORG_A_ID,
						family: {
							id: FAM_ID,
							organizationId: ORG_A_ID,
							name: "Семья Тест 207",
							groupName: "",
							headPatientId: FAM_HEAD_ID,
							primaryPatientId: FAM_HEAD_ID,
							balance: "0.00",
							balanceKopecks: 500_000n,
							createdAt: new Date(),
							updatedAt: new Date(),
						},
						patientId: FAM_SPOUSE_ID,
						debitKopecks: 100,
					}),
				RangeError,
			);

			// Preserve explicit spendLimitKopecks = 0n (blocks spend instead of treating 0n as undefined)
			await tx
				.update(patientRelationships)
				.set({ spendLimitKopecks: 0n })
				.where(eq(patientRelationships.organizationId, ORG_A_ID));
			await assert.rejects(
				() =>
					verifyFamilySpendAuthorization({
						tx,
						organizationId: ORG_A_ID,
						family: {
							id: FAM_ID,
							organizationId: ORG_A_ID,
							name: "Семья Тест 207",
							groupName: "",
							headPatientId: FAM_HEAD_ID,
							primaryPatientId: FAM_HEAD_ID,
							balance: "0.00",
							balanceKopecks: 500_000n,
							createdAt: new Date(),
							updatedAt: new Date(),
						},
						patientId: FAM_SPOUSE_ID,
						debitKopecks: 100,
					}),
				(err: unknown) => err instanceof FamilyWalletError && err.code === "SPEND_LIMIT_EXCEEDED",
			);
		});

		// familyRefundOperation: amountKopecks overflow, existingPayment overflow, cashBox balance overflow
		await assert.rejects(
			() =>
				processFamilyRefund({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_OK_ID,
					patientId: FAM_HEAD_ID,
					amountRub: 1,
					amountKopecks: OVERFLOW_KOPECKS,
					method: "cash",
					clientMutationId: generateUuidV7(),
				}),
			(err: unknown) => err instanceof RangeError && err.message.includes(OVERFLOW_KOPECKS.toString()),
		);
		await assert.rejects(
			() =>
				processFamilyRefund({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_OK_ID,
					patientId: FAM_HEAD_ID,
					amountRub: 100,
					amountKopecks: 10_000n,
					method: "cash",
					clientMutationId: MUT_EXISTING_OVERFLOW,
				}),
			(err: unknown) =>
				err instanceof RangeError && err.message.includes((-OVERFLOW_EXISTING_PAY).toString()),
		);
		await assert.rejects(
			() =>
				processFamilyRefund({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_OK_ID,
					patientId: FAM_HEAD_ID,
					amountRub: 100,
					amountKopecks: 10_000n,
					method: "cash",
					cashBoxId: BOX_OVERFLOW_ID,
					clientMutationId: generateUuidV7(),
				}),
			(err: unknown) => err instanceof RangeError && err.message.includes(OVERFLOW_BOX.toString()),
		);

		// familyWalletFacade: topup overflow & debit overflow & family balance overflow
		await assert.rejects(
			() =>
				facade.topup({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_ID,
					payerPatientId: FAM_HEAD_ID,
					amountRub: 1,
					amountKopecks: OVERFLOW_KOPECKS,
					method: "card",
					clientMutationId: generateUuidV7(),
				}),
			RangeError,
		);
		await assert.rejects(
			() =>
				facade.debit({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_ID,
					patientId: FAM_HEAD_ID,
					amountRub: 1,
					amountKopecks: OVERFLOW_KOPECKS,
					clientMutationId: generateUuidV7(),
				}),
			RangeError,
		);
		await assert.rejects(
			() =>
				facade.debit({
					organizationId: ORG_A_ID,
					familyGroupId: FAM_ID,
					patientId: FAM_HEAD_ID,
					amountRub: 100,
					amountKopecks: 10_000n,
					clientMutationId: generateUuidV7(),
				}),
			RangeError,
		);
	});
});
