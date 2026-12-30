/**
 * Batch216 P1 — Tax deduction code SSOT, billingLookups safe bigint conversion,
 * and phantom clinic/signatory removal in taxDeductionXmlBuilder (6G, PG18 + FORCE RLS).
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, normalizeTaxDeductionCode } from "@dental/shared";
import {
	findPaymentByClientMutationIdInDb,
	getDocumentForBilling,
	getPaymentsByPatientIdInDb,
} from "../../db/billing/billingLookups.js";
import {
	clinics,
	familyGroups,
	organizations,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	serviceCatalogItems,
	treatmentItems,
} from "../../db/schema.js";
import { generateFnsTaxCertificatesForFamilyLogic } from "../../services/familyWallet/familyFnsTaxService.js";
import { splitPaymentDeductionKopecks } from "../../services/medlegal/taxDeductionModules/taxDeductionCalculator.pure.js";
import { loadItemScopedRefundBreakdownInTx } from "../../services/medlegal/taxDeductionModules/taxDeductionCorrectionRepo.js";
import type { ClinicProfileSnapshot } from "../../services/medlegal/taxDeductionModules/taxDeductionTypes.js";
import {
	buildFnsPayloadForSubmission,
	buildValidatedTaxXml,
} from "../../services/medlegal/taxDeductionModules/taxDeductionXmlBuilder.pure.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch216_${randomBytes(4).toString("hex")}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const CLINIC_A_ID = fixtureUuid(NS, 3);
const FAMILY_ID = fixtureUuid(NS, 10);
const PAT_FAM_A_ID = fixtureUuid(NS, 11);
const PAT_FAM_B_ID = fixtureUuid(NS, 12);
const PAT_BILL_OVERFLOW_ID = fixtureUuid(NS, 13);
const PAT_BILL_OK_ID = fixtureUuid(NS, 14);
const PAT_BILL_FOREIGN_ID = fixtureUuid(NS, 15);

const INV_OVERFLOW_ID = fixtureUuid(NS, 21);
const INV_OK_ID = fixtureUuid(NS, 22);
const INV_FOREIGN_ID = fixtureUuid(NS, 23);

const PAY_PFLA_TOKENS_ID = fixtureUuid(NS, 31);
const PAY_RECEIPT_LINES_ID = fixtureUuid(NS, 32);
const PAY_RAW_SPACE_2_ID = fixtureUuid(NS, 33);
const PAY_FOREIGN_ID = fixtureUuid(NS, 34);

const PAY_REF_ORIG_PFLA_ID = fixtureUuid(NS, 41);
const PAY_REF_RET_PFLA_ID = fixtureUuid(NS, 42);
const PAY_REF_ORIG_TI_ID = fixtureUuid(NS, 43);
const PAY_REF_RET_TI_ID = fixtureUuid(NS, 44);

const SVC_C2_LONG_ID = fixtureUuid(NS, 51);
const SVC_C2_SPACE_ID = fixtureUuid(NS, 52);
const SVC_C1_LONG_ID = fixtureUuid(NS, 53);
const SVC_INVALID_03_ID = fixtureUuid(NS, 54);

const TI_1_ID = fixtureUuid(NS, 61);
const TI_2_ID = fixtureUuid(NS, 62);
const TI_3_ID = fixtureUuid(NS, 63);
const TI_4_ID = fixtureUuid(NS, 64);

const MUT_OVERFLOW_SINGLE = `b216-ovf-single-${NS}`;
const MUT_OVERFLOW_SPLIT = `b216-ovf-split-${NS}`;
const MUT_OK_SPLIT = `b216-ok-split-${NS}`;
const MUT_ZERO = `b216-zero-${NS}`;

const OVERFLOW_KOPECKS = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
const HALF_OVERFLOW_KOPECKS = 5_000_000_000_000_000n;

const RLS_SELECT_TABLES = [
	"family_groups",
	"patients",
	"patient_relationships",
	"payments",
	"patient_invoices",
	"generated_documents",
	"invoice_items",
	"payment_fiscal_line_allocations",
	"treatment_items",
	"service_catalog_items",
	"clinics",
	"clinic_settings_v2",
	"organizations",
] as const;

const TEST_CLINIC_INFO = {
	name: "ООО Клиника 216",
	inn: "7707083893",
	kpp: "770701001",
	ogrn: "1027700132195",
};

const TEST_SIGNATORY = {
	signatoryRole: "1" as const,
	fullName: { family: "Соколов", given: "Дмитрий", patronymic: "Павлович" },
};

function makeClinicProfile(overrides?: Partial<ClinicProfileSnapshot>): ClinicProfileSnapshot {
	return {
		organizationId: ORG_A_ID,
		clinicName: "Филиал Клиника 216",
		legalName: "ООО Реальная Клиника 216",
		inn: "7707083893",
		kpp: "770701001",
		ogrn: "1027700132195",
		address: null,
		phone: null,
		email: null,
		website: null,
		medicalLicenseNumber: null,
		medicalLicenseIssuedAt: null,
		medicalLicenseIssuer: null,
		bankDetails: null,
		signatoryName: "Соколов Дмитрий Павлович",
		signatoryTitle: null,
		mode: "small_clinic",
		timezone: "Europe/Moscow",
		defaultVisitMinutes: 30,
		scheduleDefaults: {
			workdayStart: "09:00",
			workdayEnd: "18:00",
			workingDays: [1, 2, 3, 4, 5],
			appointmentBufferMinutes: 10,
		},
		networkEnabled: false,
		egiszEnabled: false,
		egiszAutonomousMode: true,
		logoUrl: null,
		stampUrl: null,
		currency: "RUB",
		minorUnitDigits: 2,
		displayFractionDigits: 2,
		regulatoryProfile: "ru",
		updatedAt: "2026-04-01T10:00:00.000Z",
		...overrides,
	};
}

describe("Batch216 P1 — tax code SSOT, billingLookups safe bigint, and XML phantom removal (6G)", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		const paid2025 = new Date("2025-07-10T10:00:00.000Z");

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: TEST_CLINIC_INFO.name,
				inn: TEST_CLINIC_INFO.inn,
				kpp: TEST_CLINIC_INFO.kpp,
				ogrn: TEST_CLINIC_INFO.ogrn,
				signatoryName: "Соколов Дмитрий Павлович",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Основной филиал 216",
				timezone: "Europe/Moscow",
			});
			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_A_ID,
				name: "Семья 216",
				headPatientId: PAT_FAM_A_ID,
				primaryPatientId: PAT_FAM_A_ID,
			});
			await tx.insert(patients).values([
				{
					id: PAT_FAM_A_ID,
					organizationId: ORG_A_ID,
					fullName: "Волков Андрей Петрович",
					birthDate: "1986-03-11",
					phone: "+79002160001",
					familyGroupId: FAMILY_ID,
				},
				{
					id: PAT_BILL_OVERFLOW_ID,
					organizationId: ORG_A_ID,
					fullName: "Переполненный Тест Копеек",
					birthDate: "1989-01-01",
					phone: "+79002160002",
				},
				{
					id: PAT_BILL_OK_ID,
					organizationId: ORG_A_ID,
					fullName: "Обычный Пациент Биллинга",
					birthDate: "1991-02-02",
					phone: "+79002160003",
				},
			]);

			// Family tax payments exercising " 2 ", "code_2_expensive_treatment", "code_1_standard", and invalid "03"
			await tx.insert(payments).values([
				{
					id: PAY_PFLA_TOKENS_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_FAM_A_ID,
					amountKopecks: 1_000_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					note: "Процедура комплексная",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_RECEIPT_LINES_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_FAM_A_ID,
					amountKopecks: 900_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					taxDeductionCode: " 2 ",
					note: "Чек со смешанными кодами",
					fiscalReceipt: {
						items: [
							{ name: "Позиция А", amountKopecks: 400_000, taxDeductionCode: "code_2_expensive_treatment" },
							{ name: "Позиция Б", amountKopecks: 200_000, taxDeductionCode: "code_1_standard" },
							{ name: "Позиция В", amountKopecks: 150_000, taxDeductionCode: "03" },
							{ name: "Зубная паста", amountKopecks: 150_000 },
						],
					},
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_RAW_SPACE_2_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_FAM_A_ID,
					amountKopecks: 300_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					taxDeductionCode: " 2 ",
					note: "Спецпроцедура без PFLA",
					clientMutationId: generateUuidV7(),
				},
			]);

			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_PFLA_TOKENS_ID,
					receiptRole: "sell",
					itemName: "Процедура 1",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: " 2 ",
					vatRate: "vat_none",
					unitPriceKopecks: 300_000n,
					lineGrossKopecks: 300_000n,
					lineNetKopecks: 300_000n,
					cardKopecks: 300_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_PFLA_TOKENS_ID,
					receiptRole: "sell",
					itemName: "Процедура 2",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
					vatRate: "vat_none",
					unitPriceKopecks: 400_000n,
					lineGrossKopecks: 400_000n,
					lineNetKopecks: 400_000n,
					cardKopecks: 400_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_PFLA_TOKENS_ID,
					receiptRole: "sell",
					itemName: "Процедура 3",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "03",
					vatRate: "vat_none",
					unitPriceKopecks: 300_000n,
					lineGrossKopecks: 300_000n,
					lineNetKopecks: 300_000n,
					cardKopecks: 300_000n,
				},
			]);

			// Correction repo refund breakdown fixtures (sell_return PFLA + treatment_items fallback)
			await tx.insert(payments).values([
				{
					id: PAY_REF_ORIG_PFLA_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 700_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_REF_RET_PFLA_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					parentPaymentId: PAY_REF_ORIG_PFLA_ID,
					amountKopecks: -700_000n,
					method: "card",
					status: "refunded",
					paidAt: paid2025,
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_REF_ORIG_TI_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 875_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					taxDeductionCode: " 2 ",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_REF_RET_TI_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					parentPaymentId: PAY_REF_ORIG_TI_ID,
					amountKopecks: -875_000n,
					method: "card",
					status: "refunded",
					paidAt: paid2025,
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 45),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					taxDeductionCode: "01",
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 46),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					parentPaymentId: fixtureUuid(NS, 45),
					amountKopecks: -500_000n,
					method: "card",
					status: "refunded",
					paidAt: paid2025,
					clientMutationId: generateUuidV7(),
				},
			]);
			await tx.insert(paymentFiscalLineAllocations).values([
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_REF_RET_PFLA_ID,
					receiptRole: "sell_return",
					itemName: "Возврат А",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: " 2 ",
					vatRate: "vat_none",
					unitPriceKopecks: 300_000n,
					lineGrossKopecks: 300_000n,
					lineNetKopecks: 300_000n,
					cardKopecks: 300_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_REF_RET_PFLA_ID,
					receiptRole: "sell_return",
					itemName: "Возврат Б",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
					vatRate: "vat_none",
					unitPriceKopecks: 200_000n,
					lineGrossKopecks: 200_000n,
					lineNetKopecks: 200_000n,
					cardKopecks: 200_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_REF_RET_PFLA_ID,
					receiptRole: "sell_return",
					itemName: "Возврат В",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "code_1_standard",
					vatRate: "vat_none",
					unitPriceKopecks: 150_000n,
					lineGrossKopecks: 150_000n,
					lineNetKopecks: 150_000n,
					cardKopecks: 150_000n,
				},
				{
					organizationId: ORG_A_ID,
					paymentId: PAY_REF_RET_PFLA_ID,
					receiptRole: "sell_return",
					itemName: "Возврат Г",
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "03",
					vatRate: "vat_none",
					unitPriceKopecks: 50_000n,
					lineGrossKopecks: 50_000n,
					lineNetKopecks: 50_000n,
					cardKopecks: 50_000n,
				},
			]);

			await tx.insert(serviceCatalogItems).values([
				{
					id: SVC_C2_LONG_ID,
					organizationId: ORG_A_ID,
					code: `B216-C2L-${NS.slice(-4)}`,
					title: "Услуга 2 длинный код",
					taxDeductionCode: "code_2_expensive_treatment",
					isDecree458Expensive: false,
				},
				{
					id: SVC_C2_SPACE_ID,
					organizationId: ORG_A_ID,
					code: `B216-C2S-${NS.slice(-4)}`,
					title: "Услуга 2 пробелы",
					taxDeductionCode: " 2 ",
					isDecree458Expensive: false,
				},
				{
					id: SVC_C1_LONG_ID,
					organizationId: ORG_A_ID,
					code: `B216-C1L-${NS.slice(-4)}`,
					title: "Услуга 1 длинный код",
					taxDeductionCode: "code_1_standard",
					isDecree458Expensive: false,
				},
				{
					id: SVC_INVALID_03_ID,
					organizationId: ORG_A_ID,
					code: `B216-I03-${NS.slice(-4)}`,
					title: "Услуга невалидный код 03",
					taxDeductionCode: "03",
					isDecree458Expensive: false,
				},
			]);
			await tx.insert(treatmentItems).values([
				{
					id: TI_1_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					serviceId: SVC_C2_LONG_ID,
					title: "Позиция 1",
					priceKopecks: 400_000n,
					unitPriceKopecks: 400_000n,
				},
				{
					id: TI_2_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					serviceId: SVC_C2_SPACE_ID,
					title: "Позиция 2",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
				},
				{
					id: TI_3_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					serviceId: SVC_C1_LONG_ID,
					title: "Позиция 3",
					priceKopecks: 250_000n,
					unitPriceKopecks: 250_000n,
				},
				{
					id: TI_4_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					serviceId: SVC_INVALID_03_ID,
					title: "Позиция 4",
					priceKopecks: 125_000n,
					unitPriceKopecks: 125_000n,
				},
			]);

			// billingLookups fixtures: MAX_SAFE_INTEGER + 1n single, split sum overflow, normal split, zero, invoices
			await tx.insert(patientInvoices).values([
				{
					id: INV_OVERFLOW_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OVERFLOW_ID,
					status: "issued",
					totalPriceKopecks: OVERFLOW_KOPECKS,
				},
				{
					id: INV_OK_ID,
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					status: "issued",
					totalPriceKopecks: 350_000n,
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 71),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OVERFLOW_ID,
					amountKopecks: OVERFLOW_KOPECKS,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: MUT_OVERFLOW_SINGLE,
				},
				{
					id: fixtureUuid(NS, 72),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: HALF_OVERFLOW_KOPECKS,
					method: "cash",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: `${MUT_OVERFLOW_SPLIT}:cash`,
				},
				{
					id: fixtureUuid(NS, 73),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: HALF_OVERFLOW_KOPECKS,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: `${MUT_OVERFLOW_SPLIT}:card`,
				},
				{
					id: fixtureUuid(NS, 74),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 150_000n,
					method: "cash",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: `${MUT_OK_SPLIT}:cash`,
				},
				{
					id: fixtureUuid(NS, 75),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 250_000n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: `${MUT_OK_SPLIT}:card`,
				},
				{
					id: fixtureUuid(NS, 76),
					organizationId: ORG_A_ID,
					patientId: PAT_BILL_OK_ID,
					amountKopecks: 0n,
					method: "card",
					status: "paid",
					paidAt: paid2025,
					clientMutationId: MUT_ZERO,
				},
			]);
		});

		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "ООО Чужая Клиника 216",
				inn: "7702070002",
				kpp: "770201001",
				ogrn: "1027700207002",
				signatoryName: "Петров Пётр Петрович",
			});
			await tx.insert(patients).values([
				{
					id: PAT_FAM_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Чужой Пациент 216",
					birthDate: "1990-01-01",
					phone: "+79002169991",
					familyGroupId: null,
				},
				{
					id: PAT_BILL_FOREIGN_ID,
					organizationId: ORG_B_ID,
					fullName: "Чужой Биллинг 216",
					birthDate: "1990-01-02",
					phone: "+79002169992",
				},
			]);
			await tx.insert(patientInvoices).values({
				id: INV_FOREIGN_ID,
				organizationId: ORG_B_ID,
				patientId: PAT_BILL_FOREIGN_ID,
				status: "issued",
				totalPriceKopecks: 999_000n,
			});
			await tx.insert(payments).values({
				id: PAY_FOREIGN_ID,
				organizationId: ORG_B_ID,
				patientId: PAT_FAM_B_ID,
				amountKopecks: 888_000n,
				method: "card",
				status: "paid",
				paidAt: paid2025,
				clientMutationId: generateUuidV7(),
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	it("1. normalizeTaxDeductionCode & splitPaymentDeductionKopecks handle all token edges including invalid '03'", () => {
		assert.equal(normalizeTaxDeductionCode("02"), "02");
		assert.equal(normalizeTaxDeductionCode("2"), "02");
		assert.equal(normalizeTaxDeductionCode("code_2_expensive_treatment"), "02");
		assert.equal(normalizeTaxDeductionCode(" 2 "), "02");
		assert.equal(normalizeTaxDeductionCode("01"), "01");
		assert.equal(normalizeTaxDeductionCode("1"), "01");
		assert.equal(normalizeTaxDeductionCode("code_1_standard"), "01");
		assert.equal(normalizeTaxDeductionCode(" 1 "), "01");
		assert.equal(normalizeTaxDeductionCode(""), null);
		assert.equal(normalizeTaxDeductionCode(null), null);
		assert.equal(normalizeTaxDeductionCode(undefined), null);
		assert.equal(normalizeTaxDeductionCode("03"), null);

		// Payment-level tokens with no receipt items
		for (const c2 of ["02", "2", "code_2_expensive_treatment", " 2 "]) {
			assert.deepEqual(
				splitPaymentDeductionKopecks({ amountKopecks: 500_000, taxDeductionCode: c2, fiscalReceipt: null }),
				{ code1Kopecks: 0, code2Kopecks: 500_000 },
				c2,
			);
		}
		for (const c1 of ["01", "1", "code_1_standard", "", null, "03"]) {
			assert.deepEqual(
				splitPaymentDeductionKopecks({ amountKopecks: 500_000, taxDeductionCode: c1, fiscalReceipt: null }),
				{ code1Kopecks: 500_000, code2Kopecks: 0 },
				String(c1),
			);
		}

		// Item-level precedence and invalid "03" fallback (must NOT silently coerce "03" to "01")
		const mixed = splitPaymentDeductionKopecks({
			amountKopecks: 1_000_000,
			taxDeductionCode: " 2 ",
			fiscalReceipt: {
				items: [
					{ name: "Позиция 1", amountKopecks: 200_000, taxDeductionCode: "code_1_standard" },
					{ name: "Позиция 2", amountKopecks: 300_000, taxDeductionCode: "03" },
					{ name: "Позиция 3", amountKopecks: 250_000, taxDeductionCode: "code_2_expensive_treatment" },
					{ name: "Позиция 4", amountKopecks: 250_000, taxDeductionCode: " 2 " },
				],
			},
		});
		assert.deepEqual(mixed, { code1Kopecks: 200_000, code2Kopecks: 800_000 });

		// When both item and payment are invalid "03", fall through to 804n/name classifier
		const fallbackClassifier = splitPaymentDeductionKopecks({
			amountKopecks: 600_000,
			taxDeductionCode: "03",
			fiscalReceipt: {
				items: [
					{
						name: "Дентальная имплантация",
						code804n: "A16.07.054",
						amountKopecks: 600_000,
						taxDeductionCode: "03",
					},
				],
			},
		});
		assert.deepEqual(fallbackClassifier, { code1Kopecks: 0, code2Kopecks: 600_000 });
	});

	it("2. familyFnsTaxService under FORCE RLS normalizes PFLA, receipt lines, and payment codes consistently", async () => {
		const certs = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: RLS_SELECT_TABLES },
			(tx) =>
				generateFnsTaxCertificatesForFamilyLogic({
					organizationId: ORG_A_ID,
					familyGroupId: FAMILY_ID,
					taxYear: "2025",
					clinic: TEST_CLINIC_INFO,
					signatory: TEST_SIGNATORY,
					txClient: tx,
				}),
		);

		assert.equal(certs.length, 1);
		const cert = certs[0];
		assert.ok(cert);
		// PFLA: " 2 " (3k) + "code_2_expensive_treatment" (4k) = 7k c2; "03" neutral (3k) = 3k c1
		// Receipt lines (payment=" 2 "): "code_2_expensive_treatment" (4k) + "03" fallback (1.5k) = 5.5k c2; "code_1_standard" (2k) = 2k c1; toothpaste (1.5k) excluded
		// Raw payment=" 2 " (no PFLA): 3k c2
		// Total: c1 = 5 000 RUB, c2 = 15 500 RUB, grandTotal = 20 500 RUB
		assert.equal(cert.code01AmountRub, 5000);
		assert.equal(cert.code02AmountRub, 15500);
		assert.equal(cert.grandTotalRub, 20500);
		assert.ok(cert.xmlPayload.includes('КодУслуг="1" СумОпл="5000.00"'));
		assert.ok(cert.xmlPayload.includes('КодУслуг="2" СумОпл="15500.00"'));
		assert.equal(certs.some((c) => c.patientId === PAT_FAM_B_ID), false);
	});

	it("3. loadItemScopedRefundBreakdownInTx under FORCE RLS handles sell_return PFLA and treatment_items fallback tokens", async () => {
		const { pflaRes, tiRes, tiOverridingC1Res } = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: RLS_SELECT_TABLES },
			async (tx) => ({
				pflaRes: await loadItemScopedRefundBreakdownInTx(
					tx,
					ORG_A_ID,
					PAY_REF_ORIG_PFLA_ID,
					PAY_REF_RET_PFLA_ID,
					700_000,
					[TI_1_ID],
				),
				tiRes: await loadItemScopedRefundBreakdownInTx(
					tx,
					ORG_A_ID,
					PAY_REF_ORIG_TI_ID,
					PAY_REF_RET_TI_ID,
					875_000,
					[TI_1_ID, TI_2_ID, TI_3_ID, TI_4_ID],
				),
				tiOverridingC1Res: await loadItemScopedRefundBreakdownInTx(
					tx,
					ORG_A_ID,
					fixtureUuid(NS, 45),
					fixtureUuid(NS, 46),
					500_000,
					[TI_1_ID, TI_2_ID],
				),
			}),
		);

		assert.deepEqual(pflaRes, {
			hasExplicitItemBreakdown: true,
			itemCode1RefundKop: 200_000,
			itemCode2RefundKop: 500_000,
		});
		assert.deepEqual(tiRes, {
			hasExplicitItemBreakdown: true,
			itemCode1RefundKop: 250_000,
			itemCode2RefundKop: 625_000,
		});
		assert.deepEqual(tiOverridingC1Res, {
			hasExplicitItemBreakdown: true,
			itemCode1RefundKop: 0,
			itemCode2RefundKop: 500_000,
		});
	});

	it("4. billingLookups throws RangeError on MAX_SAFE_INTEGER + 1n and split sum overflow under FORCE RLS", async () => {
		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A_ID, selectTables: RLS_SELECT_TABLES },
			async (tx) => {
				await assert.rejects(
					() => findPaymentByClientMutationIdInDb(ORG_A_ID, MUT_OVERFLOW_SINGLE, tx),
					(err: unknown) => err instanceof RangeError && err.message.includes(OVERFLOW_KOPECKS.toString()),
				);

				await assert.rejects(
					() => findPaymentByClientMutationIdInDb(ORG_A_ID, MUT_OVERFLOW_SPLIT, tx),
					(err: unknown) => err instanceof RangeError && err.message.includes("10000000000000000"),
				);

				const okSplit = await findPaymentByClientMutationIdInDb(ORG_A_ID, MUT_OK_SPLIT, tx);
				assert.ok(okSplit);
				assert.equal(okSplit.method, "split");
				assert.equal(okSplit.amountRub, 4000);

				const zeroPay = await findPaymentByClientMutationIdInDb(ORG_A_ID, MUT_ZERO, tx);
				assert.ok(zeroPay);
				assert.equal(zeroPay.amountRub, 0);

				await assert.rejects(
					() => getDocumentForBilling(ORG_A_ID, INV_OVERFLOW_ID, tx),
					(err: unknown) => err instanceof RangeError && err.message.includes(OVERFLOW_KOPECKS.toString()),
				);

				const okInv = await getDocumentForBilling(ORG_A_ID, INV_OK_ID, tx);
				assert.ok(okInv);
				assert.equal(okInv.kind, "payment_invoice");
				assert.equal(okInv.totalAmountRub, 3500);

				// Cross-tenant FORCE RLS check
				const foreignInv = await getDocumentForBilling(ORG_A_ID, INV_FOREIGN_ID, tx);
				assert.equal(foreignInv, null);

				await assert.rejects(
					() => getPaymentsByPatientIdInDb(ORG_A_ID, PAT_BILL_OVERFLOW_ID, tx),
					(err: unknown) => err instanceof RangeError && err.message.includes(OVERFLOW_KOPECKS.toString()),
				);

				const okPayments = await getPaymentsByPatientIdInDb(ORG_A_ID, PAT_BILL_OK_ID, tx);
				const okSplitCash = okPayments.find((p) => p.clientMutationId === `${MUT_OK_SPLIT}:cash`);
				assert.ok(okSplitCash);
				assert.equal(okSplitCash.amountRub, 1500);
			},
		);
	});

	it("5. taxDeductionXmlBuilder never injects phantom clinic or signatory names and rejects missing legal fields with 409", () => {
		const baseArgs = {
			certificateNumber: "2026-216-01",
			issuedDateIso: "2026-04-15",
			taxYear: 2025,
			taxInspectionCode: "7707",
			certificateKind: "1" as const,
			correctionNumber: 0,
			payerFullName: "Волков Андрей Петрович",
			payerInn: "770212345681",
			payerBirthDate: "1986-03-11",
			payerIdentityDocument: "4511 123456",
			patientKinshipCode: "1" as const,
			patientFullName: "Волков Андрей Петрович",
			patientBirthDate: "1986-03-11",
			patientInn: "770212345681",
			patientIdentityDocument: "4511 123456",
			code1Kopecks: 500_000,
			code2Kopecks: 0,
		};

		// A. Missing signatoryName with legalName present -> MUST NOT coerce legalName/clinicName or phantom string
		const noSignatoryPayload = buildFnsPayloadForSubmission({
			...baseArgs,
			clinicProfile: makeClinicProfile({ signatoryName: null }),
		});
		assert.equal(noSignatoryPayload.clinic.directorName, "");
		assert.equal(noSignatoryPayload.signatory?.fullName.family, "");
		assert.equal(noSignatoryPayload.signatory?.fullName.given, "");
		assert.equal(JSON.stringify(noSignatoryPayload).includes("Руководитель клиники"), false);
		assert.throws(
			() => buildValidatedTaxXml({ payload: noSignatoryPayload, xmlEncoding: "windows-1251" }),
			(err: unknown) => err instanceof MedLegalDomainError && err.statusCode === 409 && err.code === "TaxPayloadPreflightFailed",
		);

		// B. Missing legalName & clinicName for legal entity -> MUST NOT inject "Стоматологическая клиника", rejects 409
		const noClinicNamePayload = buildFnsPayloadForSubmission({
			...baseArgs,
			clinicProfile: makeClinicProfile({ legalName: "   ", clinicName: "   " }),
		});
		assert.equal(noClinicNamePayload.clinic.name, "");
		assert.equal(JSON.stringify(noClinicNamePayload).includes("Стоматологическая клиника"), false);
		assert.throws(
			() => buildValidatedTaxXml({ payload: noClinicNamePayload, xmlEncoding: "windows-1251" }),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 409 &&
				err.code === "TaxPayloadPreflightFailed" &&
				err.message.includes("наименование клиники"),
		);

		// C. Sole proprietor (ИП, 12-digit INN) with missing signatoryName -> ipFullName is undefined, rejects 409
		const ipNoSignatoryPayload = buildFnsPayloadForSubmission({
			...baseArgs,
			clinicProfile: makeClinicProfile({
				inn: "770212345681",
				kpp: null,
				ogrn: "304770000123456",
				signatoryName: "",
				legalName: "",
				clinicName: "",
			}),
		});
		assert.equal(ipNoSignatoryPayload.clinic.ipFullName, undefined);
		assert.equal(ipNoSignatoryPayload.clinic.directorName, "");
		assert.throws(
			() => buildValidatedTaxXml({ payload: ipNoSignatoryPayload, xmlEncoding: "windows-1251" }),
			(err: unknown) => err instanceof MedLegalDomainError && err.statusCode === 409 && err.code === "TaxPayloadPreflightFailed",
		);

		// D. Valid legal entity succeeds with real name and real signatory
		const validLegalPayload = buildFnsPayloadForSubmission({
			...baseArgs,
			clinicProfile: makeClinicProfile(),
		});
		const validLegalXml = buildValidatedTaxXml({ payload: validLegalPayload, xmlEncoding: "windows-1251" });
		assert.ok(validLegalXml.xmlContent.includes('НаимОрг="ООО Реальная Клиника 216"'));
		assert.ok(validLegalXml.xmlContent.includes('Фамилия="Соколов" Имя="Дмитрий" Отчество="Павлович"'));
		assert.equal(validLegalXml.xmlContent.includes("Стоматологическая клиника"), false);
		assert.equal(validLegalXml.xmlContent.includes("Руководитель клиники"), false);

		// E. Valid sole proprietor (ИП) with empty legalName/clinicName succeeds (isLegalEntity guard must not block ИП)
		const validIpPayload = buildFnsPayloadForSubmission({
			...baseArgs,
			clinicProfile: makeClinicProfile({
				inn: "770212345681",
				kpp: null,
				ogrn: "304770000123453",
				signatoryName: "Орлов Виктор Сергеевич",
				legalName: "",
				clinicName: "",
			}),
		});
		const validIpXml = buildValidatedTaxXml({ payload: validIpPayload, xmlEncoding: "windows-1251" });
		assert.ok(validIpXml.xmlContent.includes("<СвИП"));
		assert.ok(validIpXml.xmlContent.includes('Фамилия="Орлов" Имя="Виктор" Отчество="Сергеевич"'));
	});
});
