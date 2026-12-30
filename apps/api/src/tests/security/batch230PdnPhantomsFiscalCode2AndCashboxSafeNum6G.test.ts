/**
 * Batch230 — P0 152-FZ LNA Phantoms, FFD 1.2 Code 02 SSOT & Cashbox Safe Kopecks (6G, PG18 + FORCE RLS).
 *
 * Covers:
 * 1) `pdnComplianceAndLnaService.generatePdnLnaBundleInTx`:
 *    - rejects whitespace-only org/clinic name with 409 `PdnClinicNameRequired` and writes 0 rows to PG18;
 *    - stores `null` (never `"Руководитель клиники"`) in `pdn_compliance_profiles.dpo_full_name` when DPO is unset;
 *    - never emits `"Руководитель клиники"` or `"Стоматологическая клиника"` across generated LNA docs;
 *    - persists and renders explicit `dpoFullName`, and isolates cross-tenant `pdn_compliance_profiles` via `FORCE RLS`.
 * 2) `FiscalReceiptFactory.buildFfd12Receipt`:
 *    - maps `"02"`, `"2"`, `" 2 "`, `"code_2_expensive_treatment"` -> `taxDeductionCategory: "2"`;
 *    - maps `"01"`, `"1"`, `" 1 "`, `"code_1_standard"`, `null`, `undefined`, `"03"` -> `"1"`.
 * 3) `invoiceMixedFiscalBuilder.buildAndPersistMixedPaymentFiscalPayloadInTx` (PG18):
 *    - normalizes `"code_2_expensive_treatment"`, `" 2 "`, and catalog `"code_2_expensive_treatment"` (even when
 *      `invoice_items.tax_deduction_code` is `"01"`) to `"02"`, while keeping `"01"` as `"01"`.
 * 4) `threeTierPlanSynthesizer.synthesizeThreeTierPlan` (PG18):
 *    - normalizes catalog `tax_deduction_code` tokens `"code_2_expensive_treatment"`, `" 2 "`, `"02"` (with
 *      `is_decree_458_expensive = false`) to `"02"` and computes `taxDeductionCode02BaseKopecks > 0`.
 * 5) `cashboxPaymentAdapter.validateAndResolvePaymentSplit`:
 *    - throws `RangeError` on `BigInt(Number.MAX_SAFE_INTEGER) + 1n` and `-(BigInt(Number.MAX_SAFE_INTEGER) + 1n)`;
 *    - accepts safe `bigint` (`500_000n`), exact boundary `BigInt(Number.MAX_SAFE_INTEGER)`, safe `number`, and `amountRub`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import {
	generateUuidV7,
	type CreateFiscalReceiptPayloadInput,
	type CreatePaymentInput,
} from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { validateAndResolvePaymentSplit } from "../../db/billing/cashboxPaymentAdapter.js";
import {
	clinics,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	paymentFiscalLineAllocations,
	payments,
	pdnComplianceProfiles,
	serviceCatalogItems,
	users,
} from "../../db/schema.js";
import { synthesizeThreeTierPlan } from "../../services/ai/threeTierPlanSynthesizer.js";
import { buildAndPersistMixedPaymentFiscalPayloadInTx } from "../../services/fiscal/invoiceMixedFiscalBuilder.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { generatePdnLnaBundleInTx } from "../../services/medlegal/pdnComplianceAndLnaService.js";
import { MedLegalDomainError } from "../../services/medlegal/signingEngine/types.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch230PdnPhantomsFiscalCode2AndCashboxSafeNum6G";
const ORG_EMPTY = fixtureUuid(NS, 1);
const ORG_VALID = fixtureUuid(NS, 2);
const ORG_FOREIGN = fixtureUuid(NS, 3);
const ALL_ORGS = [ORG_EMPTY, ORG_VALID, ORG_FOREIGN] as const;

const CLINIC_VALID = fixtureUuid(NS, 10);
const USER_VALID = fixtureUuid(NS, 11);
const PAT_VALID = fixtureUuid(NS, 12);
const INV_MIXED = fixtureUuid(NS, 20);
const ITEM_LONG_TOKEN = fixtureUuid(NS, 21);
const ITEM_PADDED_2 = fixtureUuid(NS, 22);
const ITEM_CATALOG_OVERRIDE = fixtureUuid(NS, 23);
const ITEM_STANDARD_01 = fixtureUuid(NS, 24);
const PAY_MIXED = fixtureUuid(NS, 25);

const SVC_CATALOG_LONG_CODE2 = fixtureUuid(NS, 30);
const SVC_3TIER_LONG = fixtureUuid(NS, 31);
const SVC_3TIER_PADDED = fixtureUuid(NS, 32);
const SVC_3TIER_02 = fixtureUuid(NS, 33);
const SVC_3TIER_01 = fixtureUuid(NS, 34);

function buildReceiptWithSummaryCode(summaryCode: unknown) {
	const input: CreateFiscalReceiptPayloadInput = {
		patientId: PAT_VALID,
		operationType: "income",
		taxationSystem: "usn_income",
		customerContact: "+79991112233",
		cashierFullName: "Петрова А.В.",
		totalKopecks: 100_000,
		electronicCardKopecks: 100_000,
		cashKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		creditKopecks: 0,
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Стоматологическая услуга",
				priceKopecks: 100_000,
				quantity: 1,
				amountKopecks: 100_000,
				subject: "service",
				method: "full_payment",
				vatRate: "vat_none",
				measure: "piece",
				taxDeductionCode: "code_1_standard",
				medicalServiceCode804n: null,
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			},
		],
		taxDeductionSummaryCode: "code_1_standard",
	};
	Object.defineProperty(input, "taxDeductionSummaryCode", {
		value: summaryCode,
		enumerable: true,
		configurable: true,
	});
	return FiscalReceiptFactory.buildFfd12Receipt(input);
}

function buildPaymentSplitInputWithAmountKopecks(amountKopecks: unknown): CreatePaymentInput {
	const input: CreatePaymentInput = {
		patientId: PAT_VALID,
		amountRub: 5000,
		method: "card",
	};
	Object.defineProperty(input, "amountKopecks", {
		value: amountKopecks,
		enumerable: true,
		configurable: true,
	});
	return input;
}

describe("Batch230 P0: 152-FZ LNA Phantoms, FFD 1.2 Code 02 SSOT & Cashbox Safe Kopecks (6G)", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_EMPTY,
					name: "   ",
					clinicMode: "small_clinic",
					signatoryName: null,
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "   ", clinicMode: "small_clinic", signatoryName: null },
				});
		});

		await withFixtureTenant(ORG_VALID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_VALID,
					name: "ООО «Клиника Бета-230»",
					clinicMode: "small_clinic",
					inn: "7702300001",
					ogrn: "1027700230001",
					signatoryName: null,
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "ООО «Клиника Бета-230»",
						clinicMode: "small_clinic",
						inn: "7702300001",
						ogrn: "1027700230001",
						signatoryName: null,
					},
				});
			await tx.delete(pdnComplianceProfiles).where(eq(pdnComplianceProfiles.organizationId, ORG_VALID));
			await tx.delete(paymentFiscalLineAllocations).where(eq(paymentFiscalLineAllocations.organizationId, ORG_VALID));
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_VALID,
					organizationId: ORG_VALID,
					name: "Филиал Бета-230",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_VALID,
					organizationId: ORG_VALID,
					role: "owner",
					fullName: "Владелец Бета-230",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PAT_VALID,
					organizationId: ORG_VALID,
					fullName: "Тестовый Пациент 230",
					phone: "+79992300001",
					status: "active",
				})
				.onConflictDoNothing();
			await upsertClinicTaxProfileInTx(tx, ORG_VALID, {
				taxSystem: "usn_income",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-01",
			});

			await tx
				.insert(serviceCatalogItems)
				.values([
				{
					id: SVC_CATALOG_LONG_CODE2,
					organizationId: ORG_VALID,
					code: "IMP-CAT-230",
					title: "Сложная костная реконструкция (каталог)",
					category: "surgery",
					specialty: "implantologist",
					priceKopecks: 1_000_000n,
					basePriceKopecks: 1_000_000n,
					durationMinutes: 60,
					taxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
					isDecree458Expensive: false,
					isActive: true,
				},
				{
					id: SVC_3TIER_LONG,
					organizationId: ORG_VALID,
					code: "IMP-3T-LONG",
					title: "Установка имплантата (длинный токен)",
					category: "surgery",
					specialty: "implantologist",
					priceKopecks: 4_000_000n,
					basePriceKopecks: 4_000_000n,
					durationMinutes: 60,
					taxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
					isDecree458Expensive: false,
					isActive: true,
				},
				{
					id: SVC_3TIER_PADDED,
					organizationId: ORG_VALID,
					code: "GRAFT-3T-PAD",
					title: "Синус-лифтинг и костная пластика",
					category: "surgery",
					specialty: "implantologist",
					priceKopecks: 5_000_000n,
					basePriceKopecks: 5_000_000n,
					durationMinutes: 90,
					taxDeductible: true,
					taxDeductionCode: " 2 ",
					isDecree458Expensive: false,
					isActive: true,
				},
				{
					id: SVC_3TIER_02,
					organizationId: ORG_VALID,
					code: "CRN-3T-02",
					title: "Восстановление челюсти коронкой",
					category: "prosthetics",
					specialty: "orthopedist",
					priceKopecks: 3_000_000n,
					basePriceKopecks: 3_000_000n,
					durationMinutes: 45,
					taxDeductible: true,
					taxDeductionCode: "02",
					isDecree458Expensive: false,
					isActive: true,
				},
				{
					id: SVC_3TIER_01,
					organizationId: ORG_VALID,
					code: "HYG-3T-01",
					title: "Профессиональная гигиена полости рта",
					category: "hygiene",
					specialty: "hygienist",
					priceKopecks: 600_000n,
					basePriceKopecks: 600_000n,
					durationMinutes: 45,
					taxDeductible: true,
					taxDeductionCode: "01",
					isDecree458Expensive: false,
					isActive: true,
				},
			]).onConflictDoNothing();

			await tx
				.insert(patientInvoices)
				.values({
					id: INV_MIXED,
					organizationId: ORG_VALID,
					clinicId: CLINIC_VALID,
					patientId: PAT_VALID,
					totalPriceKopecks: 3_500_000n,
					status: "issued",
				})
				.onConflictDoNothing();
			await tx
				.insert(invoiceItems)
				.values([
				{
					id: ITEM_LONG_TOKEN,
					organizationId: ORG_VALID,
					invoiceId: INV_MIXED,
					name: "Имплантация (длинный токен)",
					quantity: "1",
					unitPriceKopecks: 1_200_000n,
					totalPriceKopecks: 1_200_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "code_2_expensive_treatment",
				},
				{
					id: ITEM_PADDED_2,
					organizationId: ORG_VALID,
					invoiceId: INV_MIXED,
					name: "Операция (код с пробелами)",
					quantity: "1",
					unitPriceKopecks: 800_000n,
					totalPriceKopecks: 800_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: " 2 ",
				},
				{
					id: ITEM_CATALOG_OVERRIDE,
					organizationId: ORG_VALID,
					invoiceId: INV_MIXED,
					priceListItemId: SVC_CATALOG_LONG_CODE2,
					name: "Костная пластика (код 02 из каталога)",
					quantity: "1",
					unitPriceKopecks: 1_000_000n,
					totalPriceKopecks: 1_000_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
				{
					id: ITEM_STANDARD_01,
					organizationId: ORG_VALID,
					invoiceId: INV_MIXED,
					name: "Терапевтический осмотр",
					quantity: "1",
					unitPriceKopecks: 500_000n,
					totalPriceKopecks: 500_000n,
					fiscalCategory: "medical_service",
					isMedicalTaxDeductible: true,
					taxDeductionCode: "01",
				},
			]).onConflictDoNothing();
			await tx
				.insert(payments)
				.values({
					id: PAY_MIXED,
					organizationId: ORG_VALID,
					clinicId: CLINIC_VALID,
					patientId: PAT_VALID,
					invoiceId: INV_MIXED,
					amountKopecks: 3_500_000n,
					method: "card",
					status: "paid",
					clientMutationId: generateUuidV7(),
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_FOREIGN, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_FOREIGN,
					name: "ООО «Чужая Клиника 230»",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "ООО «Чужая Клиника 230»", clinicMode: "small_clinic" },
				});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
	});

	it("1. pdnComplianceAndLnaService refuses empty clinic name, stores NULL instead of phantom DPO in PG18, and isolates tenants via FORCE RLS", async () => {
		await assert.rejects(
			() =>
				withFixtureTenant(ORG_EMPTY, (tx) =>
					generatePdnLnaBundleInTx(tx, ORG_EMPTY, null, {
						entityLegalForm: "ooo",
					}),
				),
			(err: unknown) =>
				err instanceof MedLegalDomainError &&
				err.statusCode === 409 &&
				err.code === "PdnClinicNameRequired" &&
				err.message.includes("наименование клиники"),
		);

		const emptyProfiles = await withFixtureTenant(ORG_EMPTY, (tx) =>
			tx
				.select()
				.from(pdnComplianceProfiles)
				.where(eq(pdnComplianceProfiles.organizationId, ORG_EMPTY)),
		);
		assert.equal(emptyProfiles.length, 0);

		const soloBundle = await withFixtureTenant(ORG_VALID, (tx) =>
			generatePdnLnaBundleInTx(tx, ORG_VALID, USER_VALID, {
				entityLegalForm: "ip_solo",
			}),
		);
		assert.equal(soloBundle.documents.length, 12);
		assert.equal(soloBundle.profile.dpoFullName, null);
		for (const doc of soloBundle.documents) {
			assert.equal(doc.contentMarkdown.includes("Руководитель клиники"), false);
			assert.equal(doc.contentMarkdown.includes("Стоматологическая клиника"), false);
		}
		assert.ok(soloBundle.documents.find((d) => d.code === "LNA-03")?.contentMarkdown.includes("не указано"));

		const oooBundle = await withFixtureTenant(ORG_VALID, (tx) =>
			generatePdnLnaBundleInTx(tx, ORG_VALID, USER_VALID, {
				entityLegalForm: "ooo",
			}),
		);
		assert.equal(oooBundle.documents.length, 14);
		assert.equal(oooBundle.profile.dpoFullName, null);
		const lna01 = oooBundle.documents.find((d) => d.code === "LNA-01")?.contentMarkdown ?? "";
		const lna03 = oooBundle.documents.find((d) => d.code === "LNA-03")?.contentMarkdown ?? "";
		const lna14 = oooBundle.documents.find((d) => d.code === "LNA-14")?.contentMarkdown ?? "";
		assert.ok(lna01.includes("не указан"));
		assert.ok(lna03.includes("не указан"));
		assert.ok(lna14.includes("не указан"));
		for (const doc of oooBundle.documents) {
			assert.equal(doc.contentMarkdown.includes("Руководитель клиники"), false);
			assert.equal(doc.contentMarkdown.includes("Стоматологическая клиника"), false);
		}

		const [storedNull] = await withFixtureTenant(ORG_VALID, (tx) =>
			tx
				.select({ dpoFullName: pdnComplianceProfiles.dpoFullName })
				.from(pdnComplianceProfiles)
				.where(eq(pdnComplianceProfiles.organizationId, ORG_VALID)),
		);
		assert.equal(storedNull?.dpoFullName, null);

		const explicitDpoBundle = await withFixtureTenant(ORG_VALID, (tx) =>
			generatePdnLnaBundleInTx(tx, ORG_VALID, USER_VALID, {
				entityLegalForm: "ooo",
				dpoFullName: "Соколова Елена Петровна",
			}),
		);
		assert.equal(explicitDpoBundle.profile.dpoFullName, "Соколова Елена Петровна");
		assert.ok(
			explicitDpoBundle.documents
				.find((d) => d.code === "LNA-03")
				?.contentMarkdown.includes("Соколова Елена Петровна"),
		);
		assert.ok(
			explicitDpoBundle.documents
				.find((d) => d.code === "LNA-14")
				?.contentMarkdown.includes("Соколова Елена Петровна"),
		);

		const foreignVisibleCount = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_FOREIGN,
				selectTables: ["pdn_compliance_profiles"],
			},
			async (tx) => {
				const rows = await tx
					.select({ id: pdnComplianceProfiles.id })
					.from(pdnComplianceProfiles)
					.where(eq(pdnComplianceProfiles.organizationId, ORG_VALID));
				return rows.length;
			},
		);
		assert.equal(foreignVisibleCount, 0);
	});

	it("2. FiscalReceiptFactory.buildFfd12Receipt normalizes all Code 02 tokens to '2' and everything else to '1'", () => {
		for (const token of ["02", "2", " 2 ", "code_2_expensive_treatment"]) {
			const built = buildReceiptWithSummaryCode(token);
			assert.equal(
				built.taxDeductionCategory,
				"2",
				`Expected taxDeductionCategory='2' for ${JSON.stringify(token)}`,
			);
		}

		for (const token of ["01", "1", " 1 ", "code_1_standard", null, undefined, "03", ""]) {
			const built = buildReceiptWithSummaryCode(token);
			assert.equal(
				built.taxDeductionCategory,
				"1",
				`Expected taxDeductionCategory='1' for ${JSON.stringify(token)}`,
			);
		}
	});

	it("3. invoiceMixedFiscalBuilder normalizes invoice & catalog Code 02 tokens ('code_2_expensive_treatment', ' 2 ') in PG18 PFLA", async () => {
		const res = await withFixtureTenant(ORG_VALID, (tx) =>
			buildAndPersistMixedPaymentFiscalPayloadInTx(tx, {
				organizationId: ORG_VALID,
				clinicId: CLINIC_VALID,
				paymentId: PAY_MIXED,
				invoiceId: INV_MIXED,
				patientId: PAT_VALID,
				cashierFullName: "Кассир 230",
				totalKopecks: 3_500_000,
				cashKopecks: 0,
				cardKopecks: 3_500_000,
				sbpKopecks: 0,
				advanceKopecks: 0,
				fallbackItemName: "Смешанный счёт 230",
			}),
		);

		assert.equal(res.knd1151156MedicalBaseKopecks, 3_500_000);
		assert.equal(res.excludedRetailKopecks, 0);

		const byItemId = new Map<string, string | null>();
		const persisted = await withFixtureTenant(ORG_VALID, (tx) =>
			tx
				.select({
					invoiceItemId: paymentFiscalLineAllocations.invoiceItemId,
					taxDeductionCode: paymentFiscalLineAllocations.taxDeductionCode,
				})
				.from(paymentFiscalLineAllocations)
				.where(
					and(
						eq(paymentFiscalLineAllocations.organizationId, ORG_VALID),
						eq(paymentFiscalLineAllocations.paymentId, PAY_MIXED),
					),
				),
		);
		for (const row of persisted) {
			if (row.invoiceItemId) {
				byItemId.set(row.invoiceItemId, row.taxDeductionCode);
			}
		}

		assert.equal(byItemId.get(ITEM_LONG_TOKEN), "02");
		assert.equal(byItemId.get(ITEM_PADDED_2), "02");
		assert.equal(byItemId.get(ITEM_CATALOG_OVERRIDE), "02");
		assert.equal(byItemId.get(ITEM_STANDARD_01), "01");
	});

	it("4. threeTierPlanSynthesizer normalizes raw Code 02 tokens ('code_2_expensive_treatment', ' 2 ', '02') even when isDecree458Expensive is false", async () => {
		const plan = await synthesizeThreeTierPlan({
			organizationId: ORG_VALID,
			clinicId: CLINIC_VALID,
			userId: USER_VALID,
			runReadTx: (fn) => withFixtureTenant(ORG_VALID, fn),
			request: {
				patientId: PAT_VALID,
				voiceSummary:
					"Профессиональная гигиена, синус-лифтинг, установка имплантата и восстановление коронкой на 25.",
				includeAiCommentary: false,
			},
		});

		const optimumTier = plan.tiers[1];
		const flatItems = optimumTier.stages.flatMap((s) => s.items);
		const implantItem = flatItems.find((i) => i.serviceCatalogItemId === SVC_3TIER_LONG);
		const graftItem = flatItems.find((i) => i.serviceCatalogItemId === SVC_3TIER_PADDED);
		const crownItem = flatItems.find((i) => i.serviceCatalogItemId === SVC_3TIER_02);
		const hygieneItem = flatItems.find((i) => i.serviceCatalogItemId === SVC_3TIER_01);

		assert.ok(implantItem, "Expected implant catalog item in synthesized plan");
		assert.ok(graftItem, "Expected bone graft catalog item in synthesized plan");
		assert.ok(crownItem, "Expected crown catalog item in synthesized plan");
		assert.ok(hygieneItem, "Expected hygiene catalog item in synthesized plan");

		assert.equal(implantItem.taxDeductionCode, "02");
		assert.equal(implantItem.isDecree458Expensive, true);
		assert.equal(graftItem.taxDeductionCode, "02");
		assert.equal(graftItem.isDecree458Expensive, true);
		assert.equal(crownItem.taxDeductionCode, "02");
		assert.equal(crownItem.isDecree458Expensive, true);
		assert.equal(hygieneItem.taxDeductionCode, "01");
		assert.equal(hygieneItem.isDecree458Expensive, false);

		assert.equal(
			optimumTier.taxDeductionCode02BaseKopecks,
			4_000_000 + 5_000_000 + 3_000_000,
		);
		assert.equal(optimumTier.taxDeductionCode01BaseKopecks, 600_000);
	});

	it("5. cashboxPaymentAdapter.validateAndResolvePaymentSplit throws RangeError on unsafe BigInt kopecks and handles safe boundaries", () => {
		const overflowPositive = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
		const overflowNegative = -(BigInt(Number.MAX_SAFE_INTEGER) + 1n);

		assert.throws(
			() => validateAndResolvePaymentSplit(buildPaymentSplitInputWithAmountKopecks(overflowPositive)),
			(err: unknown) =>
				err instanceof RangeError && /safe integer range/i.test(err.message),
		);
		assert.throws(
			() => validateAndResolvePaymentSplit(buildPaymentSplitInputWithAmountKopecks(overflowNegative)),
			(err: unknown) =>
				err instanceof RangeError && /safe integer range/i.test(err.message),
		);

		const maxSafe = validateAndResolvePaymentSplit(
			buildPaymentSplitInputWithAmountKopecks(BigInt(Number.MAX_SAFE_INTEGER)),
		);
		assert.equal(maxSafe.incomingPaymentKopecks, Number.MAX_SAFE_INTEGER);

		const safeBigInt = validateAndResolvePaymentSplit(
			buildPaymentSplitInputWithAmountKopecks(500_000n),
		);
		assert.equal(safeBigInt.incomingPaymentKopecks, 500_000);

		const safeNumber = validateAndResolvePaymentSplit(
			buildPaymentSplitInputWithAmountKopecks(350_000),
		);
		assert.equal(safeNumber.incomingPaymentKopecks, 350_000);

		const rubFallback = validateAndResolvePaymentSplit({
			patientId: PAT_VALID,
			amountRub: 2500,
			method: "cash",
		});
		assert.equal(rubFallback.incomingPaymentKopecks, 250_000);
	});
});
