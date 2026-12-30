/**
 * Batch193 P0: ст. 219 НК РФ — построчные аллокации PFLA (payment_fiscal_line_allocations)
 * и частичные/полные возвраты в семейной справке КНД 1151156 (familyFnsTaxService.ts)
 * под реальным PG18 FORCE RLS (`withTxLocalRlsTesterRole`, NOSUPERUSER NOBYPASSRLS).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import {
	familyGroups,
	invoiceItems,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	paymentFiscalLineAllocations,
	payments,
} from "../../db/schema.js";
import { generateFnsTaxCertificatesForFamilyLogic } from "../../services/familyWallet/familyFnsTaxService.js";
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

const NS = "batch193FamilyNdflPflaPartialRefund6G";
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);

const FAMILY_ID = fixtureUuid(NS, 10);
const PAYER_ID = fixtureUuid(NS, 11);
const CHILD_BRUSH_REFUND_ID = fixtureUuid(NS, 12);
const SPOUSE_MED_REFUND_ID = fixtureUuid(NS, 13);
const PARENT_MIXED_CODE2_ID = fixtureUuid(NS, 14);
const WARD_FULL_REFUND_ID = fixtureUuid(NS, 15);
const CROSS_YEAR_MEMBER_ID = fixtureUuid(NS, 16);
const ORPHAN_RETURN_MEMBER_ID = fixtureUuid(NS, 17);
const CODE2_RAW_TOKEN_MEMBER_ID = fixtureUuid(NS, 18);
const ORG_B_PATIENT_ID = fixtureUuid(NS, 19);

const INV_A1_ID = fixtureUuid(NS, 31);
const ITEM_A1_MED_ID = fixtureUuid(NS, 32);
const ITEM_A1_BRUSH_ID = fixtureUuid(NS, 33);
const PAY_A1_SELL_ID = fixtureUuid(NS, 34);
const PAY_A1_REF_BRUSH_ID = fixtureUuid(NS, 35);

const INV_A2_ID = fixtureUuid(NS, 41);
const ITEM_A2_MED_ID = fixtureUuid(NS, 42);
const ITEM_A2_BRUSH_ID = fixtureUuid(NS, 43);
const PAY_A2_SELL_ID = fixtureUuid(NS, 44);
const PAY_A2_REF_MED_ID = fixtureUuid(NS, 45);

const INV_A3_ID = fixtureUuid(NS, 51);
const ITEM_A3_C1_ID = fixtureUuid(NS, 52);
const ITEM_A3_C2_ID = fixtureUuid(NS, 53);
const ITEM_A3_BRUSH_ID = fixtureUuid(NS, 54);
const PAY_A3_SELL_ID = fixtureUuid(NS, 55);
const PAY_A3_REF_C2_ID = fixtureUuid(NS, 56);

const INV_A4_ID = fixtureUuid(NS, 61);
const ITEM_A4_MED_ID = fixtureUuid(NS, 62);
const ITEM_A4_BRUSH_ID = fixtureUuid(NS, 63);
const PAY_A4_SELL_ID = fixtureUuid(NS, 64);
const PAY_A4_REF_FULL_ID = fixtureUuid(NS, 65);
const PAY_A4_UNRELATED_ID = fixtureUuid(NS, 66);

const INV_A5_ID = fixtureUuid(NS, 71);
const ITEM_A5_MED_ID = fixtureUuid(NS, 72);
const ITEM_A5_BRUSH_ID = fixtureUuid(NS, 73);
const PAY_A5_SELL_2025_ID = fixtureUuid(NS, 74);
const PAY_A5_REF_2026_ID = fixtureUuid(NS, 75);
const PAY_A5_SELL_2026_ID = fixtureUuid(NS, 76);

const PAY_A6_ORPHAN_SELL_ID = fixtureUuid(NS, 81);
const PAY_A6_ORPHAN_RET_ID = fixtureUuid(NS, 82);
const PAY_A7_CODE2_TOKEN_ID = fixtureUuid(NS, 83);
const PAY_A8_EXPLICIT_NONMED_FLAG_ID = fixtureUuid(NS, 84);
const PAY_ORG_B_ID = fixtureUuid(NS, 91);

const CLINIC = {
	name: "ООО Тестовая Клиника 193",
	inn: "7701234567",
	kpp: "770101001",
	ogrn: "1234567890123",
};

const SIGNATORY = {
	signatoryRole: "1" as const,
	fullName: { family: "Морозов", given: "Виктор", patronymic: "Павлович" },
};

const RLS_SELECT_TABLES = [
	"family_groups",
	"patients",
	"patient_relationships",
	"payments",
	"invoice_items",
	"payment_fiscal_line_allocations",
	"clinics",
	"clinic_settings_v2",
	"organizations",
] as const;

describe("Batch193 P0: PFLA partial/full refunds & FORCE RLS in familyFnsTaxService (ст. 219 НК РФ)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const date2025 = new Date("2025-05-10T10:00:00.000Z");
		const date2026 = new Date("2026-02-15T10:00:00.000Z");

		await withFixtureTenant(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: CLINIC.name,
				inn: CLINIC.inn,
				kpp: CLINIC.kpp,
				ogrn: CLINIC.ogrn,
				legalAddress: "г. Москва, ул. Тестовая, д. 193",
				signatoryName: "Морозов Виктор Павлович",
			});
			await upsertClinicTaxProfileInTx(tx, ORG_A_ID, {
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-01",
			});

			await tx.insert(familyGroups).values({
				id: FAMILY_ID,
				organizationId: ORG_A_ID,
				name: "Семья Тест ПФЛА 193",
				headPatientId: PAYER_ID,
				primaryPatientId: PAYER_ID,
			});

			await tx.insert(patients).values([
				{
					id: PAYER_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлов Алексей Николаевич",
					birthDate: "1983-04-12",
					phone: "+79991930001",
					familyGroupId: FAMILY_ID,
				},
				{
					id: CHILD_BRUSH_REFUND_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлова Анна Алексеевна",
					birthDate: "2015-06-20",
					phone: "+79991930002",
					familyGroupId: FAMILY_ID,
				},
				{
					id: SPOUSE_MED_REFUND_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлова Ольга Сергеевна",
					birthDate: "1985-08-14",
					phone: "+79991930003",
					familyGroupId: FAMILY_ID,
				},
				{
					id: PARENT_MIXED_CODE2_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлов Николай Фёдорович",
					birthDate: "1956-11-02",
					phone: "+79991930004",
					familyGroupId: FAMILY_ID,
				},
				{
					id: WARD_FULL_REFUND_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлов Денис Алексеевич",
					birthDate: "2017-01-09",
					phone: "+79991930005",
					familyGroupId: FAMILY_ID,
				},
				{
					id: CROSS_YEAR_MEMBER_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлова Мария Алексеевна",
					birthDate: "2013-03-18",
					phone: "+79991930006",
					familyGroupId: FAMILY_ID,
				},
				{
					id: ORPHAN_RETURN_MEMBER_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлов Игорь Николаевич",
					birthDate: "1959-09-25",
					phone: "+79991930007",
					familyGroupId: FAMILY_ID,
				},
				{
					id: CODE2_RAW_TOKEN_MEMBER_ID,
					organizationId: ORG_A_ID,
					fullName: "Орлова Светлана Ивановна",
					birthDate: "1957-12-01",
					phone: "+79991930008",
					familyGroupId: FAMILY_ID,
				},
			]);

			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: CHILD_BRUSH_REFUND_ID,
					relationshipType: "child",
					isLegalRepresentative: true,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: SPOUSE_MED_REFUND_ID,
					relationshipType: "spouse",
					isLegalRepresentative: false,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: PARENT_MIXED_CODE2_ID,
					relationshipType: "parent",
					isLegalRepresentative: false,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: WARD_FULL_REFUND_ID,
					relationshipType: "ward",
					isLegalRepresentative: true,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: CROSS_YEAR_MEMBER_ID,
					relationshipType: "child",
					isLegalRepresentative: true,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: ORPHAN_RETURN_MEMBER_ID,
					relationshipType: "parent",
					isLegalRepresentative: false,
				},
				{
					organizationId: ORG_A_ID,
					patientId: PAYER_ID,
					relatedPatientId: CODE2_RAW_TOKEN_MEMBER_ID,
					relationshipType: "parent",
					isLegalRepresentative: false,
				},
			]);

			// A1: 10 000 RUB med + 2 000 RUB brush; refund ONLY the brush (2 000 RUB) -> MUST stay 10 000 RUB!
			await tx.insert(patientInvoices).values({
				id: INV_A1_ID,
				organizationId: ORG_A_ID,
				patientId: CHILD_BRUSH_REFUND_ID,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A1_MED_ID,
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
					id: ITEM_A1_BRUSH_ID,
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
				id: PAY_A1_SELL_ID,
				organizationId: ORG_A_ID,
				patientId: CHILD_BRUSH_REFUND_ID,
				invoiceId: INV_A1_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Оплата смешанного счёта A1",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: CHILD_BRUSH_REFUND_ID,
				invoiceId: INV_A1_ID,
				paymentId: PAY_A1_SELL_ID,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A1",
			});
			await tx.insert(payments).values({
				id: PAY_A1_REF_BRUSH_ID,
				organizationId: ORG_A_ID,
				patientId: CHILD_BRUSH_REFUND_ID,
				invoiceId: INV_A1_ID,
				parentPaymentId: PAY_A1_SELL_ID,
				amountKopecks: -200_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A1_BRUSH_ID] },
				note: "Возврат позиции по чеку",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A1_REF_BRUSH_ID,
				originalPaymentId: PAY_A1_SELL_ID,
				refundedItemIds: [ITEM_A1_BRUSH_ID],
				patientId: CHILD_BRUSH_REFUND_ID,
				patientName: "Орлова Анна Алексеевна",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 200_000,
				cashKopecks: 0,
				cardKopecks: 200_000,
				sbpKopecks: 0,
				reasonText: "Возврат позиции",
			});

			// A2: 10 000 RUB med + 2 000 RUB brush; refund 3 000 RUB of med -> MUST be EXACT 7 000 RUB (NOT 7 500!)
			await tx.insert(patientInvoices).values({
				id: INV_A2_ID,
				organizationId: ORG_A_ID,
				patientId: SPOUSE_MED_REFUND_ID,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A2_MED_ID,
					organizationId: ORG_A_ID,
					invoiceId: INV_A2_ID,
					name: "Терапевтическое лечение зуба 26",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A2_BRUSH_ID,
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
				id: PAY_A2_SELL_ID,
				organizationId: ORG_A_ID,
				patientId: SPOUSE_MED_REFUND_ID,
				invoiceId: INV_A2_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Оплата смешанного счёта A2",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: SPOUSE_MED_REFUND_ID,
				invoiceId: INV_A2_ID,
				paymentId: PAY_A2_SELL_ID,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A2",
			});
			await tx.insert(payments).values({
				id: PAY_A2_REF_MED_ID,
				organizationId: ORG_A_ID,
				patientId: SPOUSE_MED_REFUND_ID,
				invoiceId: INV_A2_ID,
				parentPaymentId: PAY_A2_SELL_ID,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A2_MED_ID] },
				note: "Частичный возврат позиции",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A2_REF_MED_ID,
				originalPaymentId: PAY_A2_SELL_ID,
				refundedItemIds: [ITEM_A2_MED_ID],
				patientId: SPOUSE_MED_REFUND_ID,
				patientName: "Орлова Ольга Сергеевна",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Частичный возврат услуги",
			});

			// A3: Code 01 (5 000 RUB) + Code 02 (10 000 RUB) + brush (2 000 RUB); refund 3 000 RUB of Code 02
			// -> MUST be Code 01 = 5 000 RUB, Code 02 = 7 000 RUB!
			await tx.insert(patientInvoices).values({
				id: INV_A3_ID,
				organizationId: ORG_A_ID,
				patientId: PARENT_MIXED_CODE2_ID,
				status: "partially_refunded",
				totalPriceKopecks: 1_700_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A3_C1_ID,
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
					id: ITEM_A3_C2_ID,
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
					id: ITEM_A3_BRUSH_ID,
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
				id: PAY_A3_SELL_ID,
				organizationId: ORG_A_ID,
				patientId: PARENT_MIXED_CODE2_ID,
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
				patientId: PARENT_MIXED_CODE2_ID,
				invoiceId: INV_A3_ID,
				paymentId: PAY_A3_SELL_ID,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_700_000,
				cashKopecks: 0,
				cardKopecks: 1_700_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A3",
			});
			await tx.insert(payments).values({
				id: PAY_A3_REF_C2_ID,
				organizationId: ORG_A_ID,
				patientId: PARENT_MIXED_CODE2_ID,
				invoiceId: INV_A3_ID,
				parentPaymentId: PAY_A3_SELL_ID,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A3_C2_ID] },
				note: "Частичный возврат имплантации",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A3_REF_C2_ID,
				originalPaymentId: PAY_A3_SELL_ID,
				refundedItemIds: [ITEM_A3_C2_ID],
				patientId: PARENT_MIXED_CODE2_ID,
				patientName: "Орлов Николай Фёдорович",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Возврат части кода 02",
			});

			// A4: Full 100% refund of 12 000 RUB mixed payment (status="refunded" + refundedInPlace=true + negative counter row)
			// alongside an unrelated paid 5 000 RUB payment -> MUST be 5 000 RUB (NOT 0 RUB!)
			await tx.insert(patientInvoices).values({
				id: INV_A4_ID,
				organizationId: ORG_A_ID,
				patientId: WARD_FULL_REFUND_ID,
				status: "refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A4_MED_ID,
					organizationId: ORG_A_ID,
					invoiceId: INV_A4_ID,
					name: "Герметизация фиссур",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A4_BRUSH_ID,
					organizationId: ORG_A_ID,
					invoiceId: INV_A4_ID,
					name: "Зубная паста детская",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A4_SELL_ID,
				organizationId: ORG_A_ID,
				patientId: WARD_FULL_REFUND_ID,
				invoiceId: INV_A4_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { refundedInPlace: true },
				note: "Полностью возвращённый чек A4",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(payments).values({
				id: PAY_A4_REF_FULL_ID,
				organizationId: ORG_A_ID,
				patientId: WARD_FULL_REFUND_ID,
				invoiceId: INV_A4_ID,
				parentPaymentId: PAY_A4_SELL_ID,
				amountKopecks: -1_200_000n,
				method: "card",
				status: "refunded",
				paidAt: date2025,
				fiscalReceipt: { operationType: "income_return" },
				note: `Полный возврат [ref:${PAY_A4_SELL_ID}]`,
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(payments).values({
				id: PAY_A4_UNRELATED_ID,
				organizationId: ORG_A_ID,
				patientId: WARD_FULL_REFUND_ID,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Осмотр профилактический",
				clientMutationId: generateUuidV7(),
			});

			// A5: Cross-year partial refund: 2025 paid 10k med + 2k brush; 2026 refunded 3k med via PFLA; 2026 unrelated 8k med
			// -> 2025 cert = 7 000 RUB; 2026 cert = 8 000 RUB (NOT 5 000 RUB!)
			await tx.insert(patientInvoices).values({
				id: INV_A5_ID,
				organizationId: ORG_A_ID,
				patientId: CROSS_YEAR_MEMBER_ID,
				status: "partially_refunded",
				totalPriceKopecks: 1_200_000n,
			});
			await tx.insert(invoiceItems).values([
				{
					id: ITEM_A5_MED_ID,
					organizationId: ORG_A_ID,
					invoiceId: INV_A5_ID,
					name: "Лечение зуба 36",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_A5_BRUSH_ID,
					organizationId: ORG_A_ID,
					invoiceId: INV_A5_ID,
					name: "Зубная щётка ортодонтическая",
					quantity: "1",
					unitPriceKopecks: 200_000n,
					totalPriceKopecks: 200_000n,
					fiscalCategory: "retail_goods",
					isMedicalTaxDeductible: false,
				},
			]);
			await tx.insert(payments).values({
				id: PAY_A5_SELL_2025_ID,
				organizationId: ORG_A_ID,
				patientId: CROSS_YEAR_MEMBER_ID,
				invoiceId: INV_A5_ID,
				amountKopecks: 1_200_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Смешанный чек A5 (2025)",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				patientId: CROSS_YEAR_MEMBER_ID,
				invoiceId: INV_A5_ID,
				paymentId: PAY_A5_SELL_2025_ID,
				cashierFullName: "Кассир Тест",
				totalKopecks: 1_200_000,
				cashKopecks: 0,
				cardKopecks: 1_200_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный чек A5",
			});
			await tx.insert(payments).values({
				id: PAY_A5_REF_2026_ID,
				organizationId: ORG_A_ID,
				patientId: CROSS_YEAR_MEMBER_ID,
				invoiceId: INV_A5_ID,
				parentPaymentId: PAY_A5_SELL_2025_ID,
				amountKopecks: -300_000n,
				method: "card",
				status: "refunded",
				paidAt: date2026,
				fiscalReceipt: { operationType: "income_return", refundedItemIds: [ITEM_A5_MED_ID] },
				note: "Возврат в следующем году A5",
				clientMutationId: generateUuidV7(),
			});
			await buildAndPersistMixedRefundFiscalPayloadInTx(tx, {
				organizationId: ORG_A_ID,
				refundPaymentId: PAY_A5_REF_2026_ID,
				originalPaymentId: PAY_A5_SELL_2025_ID,
				refundedItemIds: [ITEM_A5_MED_ID],
				patientId: CROSS_YEAR_MEMBER_ID,
				patientName: "Орлова Мария Алексеевна",
				cashierFullName: "Кассир Тест",
				totalRefundKopecks: 300_000,
				cashKopecks: 0,
				cardKopecks: 300_000,
				sbpKopecks: 0,
				reasonText: "Возврат 2026 за 2025",
			});
			await tx.insert(payments).values({
				id: PAY_A5_SELL_2026_ID,
				organizationId: ORG_A_ID,
				patientId: CROSS_YEAR_MEMBER_ID,
				amountKopecks: 800_000n,
				method: "card",
				status: "paid",
				paidAt: date2026,
				note: "Профилактический приём 2026",
				clientMutationId: generateUuidV7(),
			});

			// A6: Orphan sell_return PFLA (no parentPaymentId, no sell PFLA) with retail + Code 02 rows
			await tx.insert(payments).values([
				{
					id: PAY_A6_ORPHAN_SELL_ID,
					organizationId: ORG_A_ID,
					patientId: ORPHAN_RETURN_MEMBER_ID,
					amountKopecks: 1_500_000n,
					method: "card",
					status: "paid",
					paidAt: date2025,
					taxDeductionCode: "02",
					note: "Реконструкция (без PFLA sell)",
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_A6_ORPHAN_RET_ID,
					organizationId: ORG_A_ID,
					patientId: ORPHAN_RETURN_MEMBER_ID,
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
					paymentId: PAY_A6_ORPHAN_RET_ID,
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
					paymentId: PAY_A6_ORPHAN_RET_ID,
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

			// A7: PFLA sell row with raw taxDeductionCode="2" (not "02") -> MUST classify as Code 02!
			await tx.insert(payments).values({
				id: PAY_A7_CODE2_TOKEN_ID,
				organizationId: ORG_A_ID,
				patientId: CODE2_RAW_TOKEN_MEMBER_ID,
				amountKopecks: 900_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Операция сложная",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(paymentFiscalLineAllocations).values({
				organizationId: ORG_A_ID,
				paymentId: PAY_A7_CODE2_TOKEN_ID,
				receiptRole: "sell",
				itemName: "Сложное вмешательство",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "2",
				vatRate: "vat_none",
				unitPriceKopecks: 900_000n,
				lineGrossKopecks: 900_000n,
				lineNetKopecks: 900_000n,
				cardKopecks: 900_000n,
			});

			// A8: PFLA sell row with fiscalCategory="medical_service" and neutral itemName,
			// but explicit isMedicalTaxDeductible=false -> MUST be excluded solely by the flag (kills M3)!
			await tx.insert(payments).values({
				id: PAY_A8_EXPLICIT_NONMED_FLAG_ID,
				organizationId: ORG_A_ID,
				patientId: CODE2_RAW_TOKEN_MEMBER_ID,
				amountKopecks: 400_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Дополнительный комплект",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(paymentFiscalLineAllocations).values({
				organizationId: ORG_A_ID,
				paymentId: PAY_A8_EXPLICIT_NONMED_FLAG_ID,
				receiptRole: "sell",
				itemName: "Комплект индивидуального ухода",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: false,
				taxDeductionCode: null,
				vatRate: "vat_none",
				unitPriceKopecks: 400_000n,
				lineGrossKopecks: 400_000n,
				lineNetKopecks: 400_000n,
				cardKopecks: 400_000n,
			});
		});

		// Org B: cross-tenant isolation probe with PFLA row that MUST never leak into Org A
		await withFixtureTenant(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "ООО Чужая Клиника Б 193",
				inn: "7709876543",
				kpp: "770901001",
				ogrn: "1027700999888",
			});
			await tx.insert(patients).values({
				id: ORG_B_PATIENT_ID,
				organizationId: ORG_B_ID,
				fullName: "Чужой Пациент Тестович",
				birthDate: "1990-01-01",
				phone: "+79991939999",
			});
			await tx.insert(payments).values({
				id: PAY_ORG_B_ID,
				organizationId: ORG_B_ID,
				patientId: ORG_B_PATIENT_ID,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
				paidAt: date2025,
				note: "Чужой платёж Б",
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(paymentFiscalLineAllocations).values({
				organizationId: ORG_B_ID,
				paymentId: PAY_ORG_B_ID,
				receiptRole: "sell",
				itemName: "Чужая услуга Б",
				fiscalCategory: "medical_service",
				isMedicalTaxDeductible: true,
				taxDeductionCode: "01",
				vatRate: "vat_none",
				unitPriceKopecks: 500_000n,
				lineGrossKopecks: 500_000n,
				lineNetKopecks: 500_000n,
				cardKopecks: 500_000n,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
	});

	it("1. 2025 год под NOSUPERUSER NOBYPASSRLS FORCE RLS: точный учёт PFLA частичных/полных возвратов", async () => {
		const certs = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A_ID,
				selectTables: RLS_SELECT_TABLES,
			},
			(tx) =>
				generateFnsTaxCertificatesForFamilyLogic({
					organizationId: ORG_A_ID,
					familyGroupId: FAMILY_ID,
					taxYear: "2025",
					clinic: CLINIC,
					signatory: SIGNATORY,
					txClient: tx,
				}),
		);

		// A1: 10 000 med + 2 000 brush, returned ONLY brush -> MUST keep full 10 000 RUB!
		const brushOnlyRefundCert = certs.find((c) => c.patientId === CHILD_BRUSH_REFUND_ID);
		assert.ok(brushOnlyRefundCert, "Ожидалась справка для A1");
		assert.equal(brushOnlyRefundCert.code01AmountRub, 10000);
		assert.equal(brushOnlyRefundCert.code02AmountRub, 0);
		assert.equal(brushOnlyRefundCert.estimated13PercentRefundRub, 1300);

		// A2: 10 000 med + 2 000 brush, returned 3 000 med -> MUST be EXACT 7 000 RUB (NOT 7 500!)
		const medPartialRefundCert = certs.find((c) => c.patientId === SPOUSE_MED_REFUND_ID);
		assert.ok(medPartialRefundCert, "Ожидалась справка для A2");
		assert.equal(medPartialRefundCert.code01AmountRub, 7000);
		assert.equal(medPartialRefundCert.code02AmountRub, 0);
		assert.equal(medPartialRefundCert.estimated13PercentRefundRub, 910);

		// A3: Code 01 (5 000) + Code 02 (10 000) + brush (2 000), returned 3 000 of Code 02
		const code2MixedCert = certs.find((c) => c.patientId === PARENT_MIXED_CODE2_ID);
		assert.ok(code2MixedCert, "Ожидалась справка для A3");
		assert.equal(code2MixedCert.code01AmountRub, 5000);
		assert.equal(code2MixedCert.code02AmountRub, 7000);
		assert.equal(code2MixedCert.grandTotalRub, 12000);
		assert.equal(code2MixedCert.estimated13PercentRefundRub, 1560);

		// A4: Full 100% refund of 12 000 alongside unrelated 5 000 -> MUST be 5 000 RUB (NOT 0!)
		const fullRefundCert = certs.find((c) => c.patientId === WARD_FULL_REFUND_ID);
		assert.ok(fullRefundCert, "Ожидалась справка для A4");
		assert.equal(fullRefundCert.code01AmountRub, 5000);
		assert.equal(fullRefundCert.estimated13PercentRefundRub, 650);

		// A5 (2025): paid 10k med + 2k brush in 2025, refunded 3k med in 2026 via PFLA -> 2025 = 7 000 RUB
		const crossYear2025Cert = certs.find((c) => c.patientId === CROSS_YEAR_MEMBER_ID);
		assert.ok(crossYear2025Cert, "Ожидалась справка для A5 (2025)");
		assert.equal(crossYear2025Cert.code01AmountRub, 7000);
		assert.equal(crossYear2025Cert.estimated13PercentRefundRub, 910);

		// A6: Orphan sell_return PFLA (2k brush + 3k Code 02) subtracted from 15k Code 02 -> 12 000 RUB Code 02
		const orphanCert = certs.find((c) => c.patientId === ORPHAN_RETURN_MEMBER_ID);
		assert.ok(orphanCert, "Ожидалась справка для A6");
		assert.equal(orphanCert.code01AmountRub, 0);
		assert.equal(orphanCert.code02AmountRub, 12000);
		assert.equal(orphanCert.estimated13PercentRefundRub, 1560);

		// A7: Raw taxDeductionCode="2" token on PFLA sell row -> MUST classify as Code 02 (9 000 RUB)
		const rawCode2Cert = certs.find((c) => c.patientId === CODE2_RAW_TOKEN_MEMBER_ID);
		assert.ok(rawCode2Cert, "Ожидалась справка для A7");
		assert.equal(rawCode2Cert.code01AmountRub, 0);
		assert.equal(rawCode2Cert.code02AmountRub, 9000);
		assert.equal(rawCode2Cert.estimated13PercentRefundRub, 1170);

		// Cross-tenant isolation: Org B patient must never appear in Org A certs
		assert.equal(
			certs.some((c) => c.patientId === ORG_B_PATIENT_ID),
			false,
		);
	});

	it("2. 2026 год под FORCE RLS: межгодовой PFLA-возврат 2025 не обнуляет свежие оплаты 2026", async () => {
		const certs2026 = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A_ID,
				selectTables: RLS_SELECT_TABLES,
			},
			(tx) =>
				generateFnsTaxCertificatesForFamilyLogic({
					organizationId: ORG_A_ID,
					familyGroupId: FAMILY_ID,
					taxYear: "2026",
					clinic: CLINIC,
					signatory: SIGNATORY,
					txClient: tx,
				}),
		);

		assert.equal(certs2026.length, 1);
		const member2026Cert = certs2026[0];
		assert.ok(member2026Cert);
		assert.equal(member2026Cert.patientId, CROSS_YEAR_MEMBER_ID);
		assert.equal(member2026Cert.code01AmountRub, 8000);
		assert.equal(member2026Cert.estimated13PercentRefundRub, 1040);
	});

	it("3. FORCE RLS отрицательная проверка: в контексте Org B семейная группа Org A недоступна", async () => {
		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B_ID,
						selectTables: RLS_SELECT_TABLES,
					},
					(tx) =>
						generateFnsTaxCertificatesForFamilyLogic({
							organizationId: ORG_B_ID,
							familyGroupId: FAMILY_ID,
							taxYear: "2025",
							clinic: CLINIC,
							signatory: SIGNATORY,
							txClient: tx,
						}),
				),
			(err: unknown) => err instanceof Error && err.message.includes("Семейная группа не найдена"),
		);
	});
});
