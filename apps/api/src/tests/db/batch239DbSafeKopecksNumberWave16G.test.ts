import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import {
	createGeneratedDocumentInDb,
	getDocumentById,
	issueGeneratedDocumentInDb,
	treatmentItemRubAmounts,
} from "../../db/documentQuery.js";
import {
	extractAppointments,
	extractTreatmentItems,
} from "../../db/domainHydration/sliceModules/clinicalSliceExtractors.js";
import {
	extractDocuments,
	extractPatients,
	extractPayments,
} from "../../db/domainHydration/sliceModules/financeSliceExtractors.js";
import type { DomainStateHydrationReport } from "../../db/domainHydration/types.js";
import { patientAccountBalancesRub } from "../../db/patientsQueryModules/patientBalanceAndDebtsQuery.js";
import {
	getActivePriceFreezeToken,
	issuePriceFreezeToken,
	setPlanDiscountMode,
} from "../../db/priceFreezeTokensQuery.js";
import * as schema from "../../db/schema.js";
import { getClinicFiscalSettingsFromDb } from "../../db/settings/clinicFiscalQueries.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `b239SafeKop-${crypto.randomUUID().slice(0, 8)}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const USER_A = fixtureUuid(NS, 10);
const PAT_A = fixtureUuid(NS, 20);
const PAT_EMPTY = fixtureUuid(NS, 21);
const CHAIR_A = fixtureUuid(NS, 30);
const APPT_A = fixtureUuid(NS, 31);
const LAB_A = fixtureUuid(NS, 32);
const TI_VALID = fixtureUuid(NS, 40);
const PAY_VALID = fixtureUuid(NS, 50);
const PAY_REFUND = fixtureUuid(NS, 51);
const PLAN_VALID = fixtureUuid(NS, 60);
const PLAN_LEGACY = fixtureUuid(NS, 61);
const PLAN_OVERFLOW_PRICE = fixtureUuid(NS, 62);
const PLAN_OVERFLOW_DISC = fixtureUuid(NS, 63);
const PLAN_OVERFLOW_NEG_DISC = fixtureUuid(NS, 64);
const CASHBOX_A = fixtureUuid(NS, 70);

const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE = BigInt(Number.MIN_SAFE_INTEGER);
const OVERFLOW_POS = MAX_SAFE + 1n;
const OVERFLOW_NEG = MIN_SAFE - 1n;

function makeReport(organizationId: string): DomainStateHydrationReport {
	return {
		organizationId,
		mode: "database",
		organizationFound: true,
		counts: {},
		skipped: {},
		warnings: [],
		unavailable: [],
	};
}

describe("Batch239 — DB toSafeKopecksNumber Wave 1 (6 files, PG18 + FORCE RLS)", { concurrency: 1 }, () => {
	let baseDocRow: typeof schema.generatedDocuments.$inferSelect;
	let baseTreatmentItemRow: typeof schema.treatmentItems.$inferSelect;
	let basePatientRow: typeof schema.patients.$inferSelect;
	let basePaymentRow: typeof schema.payments.$inferSelect;
	let baseRefundPaymentRow: typeof schema.payments.$inferSelect;
	let baseAppointmentRow: typeof schema.appointments.$inferSelect;
	let baseLabOrderRow: typeof schema.labOrders.$inferSelect;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Batch239 Org B (Isolation)",
			});
		});

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Batch239 Org A",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch239",
			});
			await tx.insert(schema.users).values({
				id: USER_A,
				organizationId: ORG_A,
				fullName: "Врач Тестовый",
				role: "doctor",
				isActive: true,
			});
			await tx.insert(schema.patients).values([
				{
					id: PAT_A,
					organizationId: ORG_A,
					fullName: "Пациент Безопасных Копеек",
				},
				{
					id: PAT_EMPTY,
					organizationId: ORG_A,
					fullName: "Пациент Без Операций",
				},
			]);
			await tx.insert(schema.chairs).values({
				id: CHAIR_A,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				name: "Кресло 1",
				isActive: true,
			});
			const startsAt = new Date("2026-12-30T10:00:00.000Z");
			const endsAt = new Date("2026-12-30T11:00:00.000Z");
			await tx.insert(schema.appointments).values({
				id: APPT_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				doctorUserId: USER_A,
				chairId: CHAIR_A,
				status: "planned",
				startsAt,
				endsAt,
				reason: "Примерка коронки",
				toothNumber: 16,
			});
			await tx.insert(schema.labOrders).values({
				id: LAB_A,
				organizationId: ORG_A,
				patientId: PAT_A,
				appointmentId: APPT_A,
				doctorId: USER_A,
				secureToken: `tok-b239-${crypto.randomUUID()}`,
				toothFdi: "16",
				material: "Цирконий",
				colorVita: "A2",
				status: "received",
				priceKopecks: 150050n,
				labCostKopecks: 50000n,
			});
			await tx.insert(schema.treatmentItems).values({
				id: TI_VALID,
				organizationId: ORG_A,
				patientId: PAT_A,
				title: "Консультация",
				quantity: "1",
				priceKopecks: 150050n,
				unitPriceKopecks: 150050n,
				discountKopecks: 20000n,
				status: "completed",
			});
			await tx.insert(schema.payments).values([
				{
					id: PAY_VALID,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: 150050n,
					method: "card",
					status: "paid",
				},
				{
					id: PAY_REFUND,
					organizationId: ORG_A,
					patientId: PAT_A,
					amountKopecks: -50050n,
					method: "card",
					status: "refunded",
				},
			]);
			await tx.insert(schema.treatmentPlans).values([
				{
					id: PLAN_VALID,
					organizationId: ORG_A,
					patientId: PAT_A,
					title: "План валидный",
					name: "План валидный",
				},
				{
					id: PLAN_LEGACY,
					organizationId: ORG_A,
					patientId: PAT_A,
					title: "План легаси руб",
					name: "План легаси руб",
				},
				{
					id: PLAN_OVERFLOW_PRICE,
					organizationId: ORG_A,
					patientId: PAT_A,
					title: "План переполнение цены",
					name: "План переполнение цены",
				},
				{
					id: PLAN_OVERFLOW_DISC,
					organizationId: ORG_A,
					patientId: PAT_A,
					title: "План переполнение скидки",
					name: "План переполнение скидки",
				},
				{
					id: PLAN_OVERFLOW_NEG_DISC,
					organizationId: ORG_A,
					patientId: PAT_A,
					title: "План отрицательное переполнение скидки",
					name: "План отрицательное переполнение скидки",
				},
			]);
			await tx.insert(schema.treatmentPlanItemsNew).values([
				{
					organizationId: ORG_A,
					planId: PLAN_VALID,
					priceId: "srv-1::Осмотр",
					quantity: 2,
					price: "0.00",
					discount: "0.00",
					priceKopecks: 500050n,
					discountKopecks: 50000n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_LEGACY,
					priceId: "srv-legacy::Консультация",
					quantity: 1,
					price: "1200.50",
					discount: "100.25",
					priceKopecks: 0n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_OVERFLOW_PRICE,
					priceId: "srv-ovp::Тест",
					quantity: 1,
					price: "0.00",
					discount: "0.00",
					priceKopecks: OVERFLOW_POS,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_OVERFLOW_DISC,
					priceId: "srv-ovd::Тест",
					quantity: 1,
					price: "100.00",
					discount: "0.00",
					priceKopecks: 10000n,
					discountKopecks: OVERFLOW_POS,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_OVERFLOW_NEG_DISC,
					priceId: "srv-ovnd::Тест",
					quantity: 1,
					price: "100.00",
					discount: "0.00",
					priceKopecks: 10000n,
					discountKopecks: OVERFLOW_NEG,
					phase: 1,
				},
			]);
			await tx.insert(schema.cashBoxes).values({
				id: CASHBOX_A,
				organizationId: ORG_A,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 150050n,
			});

			const [docRow] = await tx
				.insert(schema.generatedDocuments)
				.values({
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "tax_deduction_application",
					title: "Базовый документ",
					status: "draft",
					totalAmountKopecks: 150050n,
				})
				.returning();
			assert.ok(docRow);
			baseDocRow = docRow;

			const [tiRow] = await tx
				.select()
				.from(schema.treatmentItems)
				.where(eq(schema.treatmentItems.id, TI_VALID));
			const [patRow] = await tx
				.select()
				.from(schema.patients)
				.where(eq(schema.patients.id, PAT_A));
			const [payRow] = await tx
				.select()
				.from(schema.payments)
				.where(eq(schema.payments.id, PAY_VALID));
			const [refRow] = await tx
				.select()
				.from(schema.payments)
				.where(eq(schema.payments.id, PAY_REFUND));
			const [apptRow] = await tx
				.select()
				.from(schema.appointments)
				.where(eq(schema.appointments.id, APPT_A));
			const [labRow] = await tx
				.select()
				.from(schema.labOrders)
				.where(eq(schema.labOrders.id, LAB_A));

			assert.ok(tiRow && patRow && payRow && refRow && apptRow && labRow);
			baseTreatmentItemRow = tiRow;
			basePatientRow = patRow;
			basePaymentRow = payRow;
			baseRefundPaymentRow = refRow;
			baseAppointmentRow = apptRow;
			baseLabOrderRow = labRow;
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("0. SSOT safeJson.toSafeKopecksNumber accepts ±MAX_SAFE_INTEGER and throws RangeError beyond", () => {
		assert.equal(toSafeKopecksNumber(0n), 0);
		assert.equal(toSafeKopecksNumber(-500n), -500);
		assert.equal(toSafeKopecksNumber(MAX_SAFE), Number.MAX_SAFE_INTEGER);
		assert.equal(toSafeKopecksNumber(MIN_SAFE), Number.MIN_SAFE_INTEGER);
		assert.equal(toSafeKopecksNumber(null), 0);
		assert.equal(toSafeKopecksNumber(undefined), 0);
		assert.throws(() => toSafeKopecksNumber(OVERFLOW_POS), RangeError);
		assert.throws(() => toSafeKopecksNumber(OVERFLOW_NEG), RangeError);
	});

	it("1. documentQuery: create/get/issue preserve null/0/negative/MAX_SAFE and reject overflow & non-finite", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const docNull = await createGeneratedDocumentInDb(ORG_A, {
				patientId: PAT_A,
				kind: "tax_deduction_application",
				totalAmountKopecks: null,
				tx,
			});
			assert.equal(docNull.totalAmountKopecks, null);
			assert.equal(docNull.totalAmountRub, null);

			const docZero = await createGeneratedDocumentInDb(ORG_A, {
				patientId: PAT_A,
				kind: "tax_deduction_application",
				totalAmountKopecks: 0n,
				tx,
			});
			assert.equal(docZero.totalAmountKopecks, 0);
			assert.equal(docZero.totalAmountRub, 0);

			const docNeg = await createGeneratedDocumentInDb(ORG_A, {
				patientId: PAT_A,
				kind: "tax_deduction_application",
				totalAmountKopecks: -50050n,
				tx,
			});
			assert.equal(docNeg.totalAmountKopecks, -50050);
			assert.equal(docNeg.totalAmountRub, -500.5);

			const docMax = await createGeneratedDocumentInDb(ORG_A, {
				patientId: PAT_A,
				kind: "tax_deduction_application",
				totalAmountKopecks: MAX_SAFE,
				tx,
			});
			assert.equal(docMax.totalAmountKopecks, Number.MAX_SAFE_INTEGER);

			const issued = await issueGeneratedDocumentInDb(ORG_A, docZero.id, {
				issuedByUserId: USER_A,
				totalAmountKopecks: 123456n,
				tx,
			});
			assert.ok(issued);
			assert.equal(issued.totalAmountKopecks, 123456);

			await assert.rejects(
				() =>
					createGeneratedDocumentInDb(ORG_A, {
						patientId: PAT_A,
						kind: "tax_deduction_application",
						totalAmountKopecks: OVERFLOW_POS,
						tx,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					createGeneratedDocumentInDb(ORG_A, {
						patientId: PAT_A,
						kind: "tax_deduction_application",
						totalAmountKopecks: Number.NaN,
						tx,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					createGeneratedDocumentInDb(ORG_A, {
						patientId: PAT_A,
						kind: "tax_deduction_application",
						totalAmountKopecks: Number.POSITIVE_INFINITY,
						tx,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					issueGeneratedDocumentInDb(ORG_A, docNull.id, {
						issuedByUserId: USER_A,
						totalAmountKopecks: OVERFLOW_NEG,
						tx,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					issueGeneratedDocumentInDb(ORG_A, docNull.id, {
						issuedByUserId: USER_A,
						totalAmountKopecks: Number.NaN,
						tx,
					}),
				RangeError,
			);

			await tx
				.update(schema.generatedDocuments)
				.set({ totalAmountKopecks: OVERFLOW_POS })
				.where(eq(schema.generatedDocuments.id, baseDocRow.id));
			await assert.rejects(
				() => getDocumentById(ORG_A, baseDocRow.id, tx),
				RangeError,
			);
			await tx
				.update(schema.generatedDocuments)
				.set({ totalAmountKopecks: 150050n })
				.where(eq(schema.generatedDocuments.id, baseDocRow.id));
		});

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["generated_documents"] },
			async (tx) => {
				const crossTenant = await getDocumentById(ORG_A, baseDocRow.id, tx);
				assert.equal(crossTenant, null);
				const wrongOrgFilter = await getDocumentById(ORG_B, baseDocRow.id, tx);
				assert.equal(wrongOrgFilter, null);
			},
		);

		assert.deepEqual(
			treatmentItemRubAmounts({ unitPriceKopecks: 150050n, discountKopecks: 0n }),
			{ unitPriceRub: 1500.5, discountRub: 0 },
		);
		assert.throws(
			() => treatmentItemRubAmounts({ unitPriceKopecks: OVERFLOW_POS }),
			RangeError,
		);
	});

	it("2. clinicalSliceExtractors: safe conversion & RangeError on treatmentItems and labOrder priceKopecks", () => {
		const validItems = extractTreatmentItems(
			[
				baseTreatmentItemRow,
				{ ...baseTreatmentItemRow, unitPriceKopecks: 0n, discountKopecks: -500n },
				{ ...baseTreatmentItemRow, unitPriceKopecks: MAX_SAFE, discountKopecks: 0n },
			],
			makeReport(ORG_A),
		);
		assert.equal(validItems.length, 3);
		assert.equal(validItems[0]?.unitPriceRub, 1500.5);
		assert.equal(validItems[0]?.discountRub, 200);
		assert.equal(validItems[1]?.unitPriceRub, 0);
		assert.equal(validItems[1]?.discountRub, 0);
		assert.equal(validItems[2]?.unitPriceRub, Number.MAX_SAFE_INTEGER / 100);

		assert.throws(
			() =>
				extractTreatmentItems(
					[{ ...baseTreatmentItemRow, unitPriceKopecks: OVERFLOW_POS }],
					makeReport(ORG_A),
				),
			RangeError,
		);
		assert.throws(
			() =>
				extractTreatmentItems(
					[{ ...baseTreatmentItemRow, discountKopecks: OVERFLOW_NEG }],
					makeReport(ORG_A),
				),
			RangeError,
		);

		const validAppts = extractAppointments(
			[baseAppointmentRow],
			makeReport(ORG_A),
			[baseLabOrderRow],
		);
		assert.equal(validAppts[0]?.labOrder?.priceRub, 1500.5);

		assert.throws(
			() =>
				extractAppointments(
					[baseAppointmentRow],
					makeReport(ORG_A),
					[{ ...baseLabOrderRow, priceKopecks: OVERFLOW_POS }],
				),
			RangeError,
		);
	});

	it("3. financeSliceExtractors: safe conversion & RangeError on patients, payments (incl. refunds), documents", () => {
		const patientsOut = extractPatients(
			[basePatientRow],
			[basePaymentRow],
			[baseTreatmentItemRow],
			makeReport(ORG_A),
		);
		assert.equal(patientsOut[0]?.balanceKopecks, 20000);
		assert.equal(patientsOut[0]?.balanceRub, 200);

		assert.throws(
			() =>
				extractPatients(
					[basePatientRow],
					[],
					[{ ...baseTreatmentItemRow, unitPriceKopecks: OVERFLOW_POS }],
					makeReport(ORG_A),
				),
			RangeError,
		);
		assert.throws(
			() =>
				extractPatients(
					[basePatientRow],
					[],
					[{ ...baseTreatmentItemRow, discountKopecks: OVERFLOW_NEG }],
					makeReport(ORG_A),
				),
			RangeError,
		);

		const paymentsOut = extractPayments(
			[
				basePaymentRow,
				baseRefundPaymentRow,
				{ ...basePaymentRow, amountKopecks: 0n },
				{ ...basePaymentRow, amountKopecks: MAX_SAFE },
			],
			makeReport(ORG_A),
		);
		assert.equal(paymentsOut.length, 4);
		assert.equal(paymentsOut[0]?.amountRub, 1500.5);
		assert.equal(paymentsOut[1]?.status, "refunded");
		assert.equal(paymentsOut[1]?.amountRub, 500.5);
		assert.equal(paymentsOut[2]?.amountRub, 0);

		assert.throws(
			() =>
				extractPayments(
					[{ ...basePaymentRow, amountKopecks: OVERFLOW_POS }],
					makeReport(ORG_A),
				),
			RangeError,
		);
		assert.throws(
			() =>
				extractPayments(
					[{ ...baseRefundPaymentRow, amountKopecks: OVERFLOW_NEG }],
					makeReport(ORG_A),
				),
			RangeError,
		);

		const docsOut = extractDocuments(
			[
				{ ...baseDocRow, totalAmountKopecks: null },
				{ ...baseDocRow, totalAmountKopecks: 0n },
				{ ...baseDocRow, totalAmountKopecks: 150050n },
			],
			makeReport(ORG_A),
		);
		assert.equal(docsOut[0]?.totalAmountRub, null);
		assert.equal(docsOut[1]?.totalAmountRub, 0);
		assert.equal(docsOut[2]?.totalAmountRub, 1500.5);

		assert.throws(
			() =>
				extractDocuments(
					[{ ...baseDocRow, totalAmountKopecks: OVERFLOW_POS }],
					makeReport(ORG_A),
				),
			RangeError,
		);
		assert.throws(
			() =>
				extractDocuments(
					[{ ...baseDocRow, totalAmountKopecks: OVERFLOW_NEG }],
					makeReport(ORG_A),
				),
			RangeError,
		);
	});

	it("4. patientBalanceAndDebtsQuery: PG18 + FORCE RLS valid balance and isolates unsafe kopecks per patient", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const balances = await patientAccountBalancesRub(
				ORG_A,
				[PAT_A, PAT_EMPTY],
				tx,
			);
			// Charged 1500.50 - 200.00 = 1300.50; Paid 1500.50 - 500.50 = 1000.00 => balance = -300.50
			assert.equal(balances.get(PAT_A), -300.5);
			assert.equal(balances.get(PAT_EMPTY), 0);
		});

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["treatment_items", "payments", "patient_invoices"],
			},
			async (tx) => {
				const isolated = await patientAccountBalancesRub(ORG_A, [PAT_A], tx);
				assert.equal(isolated.get(PAT_A), 0);
				const wrongOrgFilter = await patientAccountBalancesRub(ORG_B, [PAT_A], tx);
				assert.equal(wrongOrgFilter.get(PAT_A), 0);
			},
		);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(schema.treatmentItems)
				.set({ unitPriceKopecks: OVERFLOW_POS })
				.where(eq(schema.treatmentItems.id, TI_VALID));
			const unitPriceOvfBalances = await patientAccountBalancesRub(
				ORG_A,
				[PAT_A, PAT_EMPTY],
				tx,
			);
			assert.equal(unitPriceOvfBalances.get(PAT_A), null);
			assert.equal(unitPriceOvfBalances.get(PAT_EMPTY), 0);

			await tx
				.update(schema.treatmentItems)
				.set({ unitPriceKopecks: 150050n, discountKopecks: OVERFLOW_NEG })
				.where(eq(schema.treatmentItems.id, TI_VALID));
			const discountOvfBalances = await patientAccountBalancesRub(
				ORG_A,
				[PAT_A, PAT_EMPTY],
				tx,
			);
			assert.equal(discountOvfBalances.get(PAT_A), null);
			assert.equal(discountOvfBalances.get(PAT_EMPTY), 0);

			await tx
				.update(schema.treatmentItems)
				.set({ unitPriceKopecks: 150050n, discountKopecks: 20000n })
				.where(eq(schema.treatmentItems.id, TI_VALID));
		});
	});

	it("5. priceFreezeTokensQuery: PG18 valid kopecks + legacy rub fallback + RangeError on overflow", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const issued = await issuePriceFreezeToken(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_VALID,
				actorUserId: USER_A,
			});
			assert.equal(issued.itemsCount, 1);

			const active = await getActivePriceFreezeToken(
				tx,
				ORG_A,
				PLAN_VALID,
				PAT_A,
			);
			assert.equal(active?.frozenPrices[0]?.lockedUnitPriceKopecks, 500050);
			assert.equal(active?.frozenPrices[0]?.lockedUnitPriceRub, 5000.5);
			assert.equal(active?.frozenPrices[0]?.lockedDiscountRub, 500);

			const discountRes = await setPlanDiscountMode(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_VALID,
				discountMode: "on_selection",
			});
			assert.equal(discountRes.totalPriceRub, 9501);
			assert.equal(discountRes.totalDiscountRub, 500);

			await issuePriceFreezeToken(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_LEGACY,
				actorUserId: USER_A,
			});
			const legacyActive = await getActivePriceFreezeToken(
				tx,
				ORG_A,
				PLAN_LEGACY,
				PAT_A,
			);
			assert.equal(legacyActive?.frozenPrices[0]?.lockedUnitPriceKopecks, 120050);
			assert.equal(legacyActive?.frozenPrices[0]?.lockedDiscountRub, 100.25);

			await assert.rejects(
				() =>
					issuePriceFreezeToken(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_OVERFLOW_PRICE,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					issuePriceFreezeToken(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_OVERFLOW_DISC,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					issuePriceFreezeToken(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_OVERFLOW_NEG_DISC,
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					setPlanDiscountMode(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_OVERFLOW_PRICE,
						discountMode: "none",
					}),
				RangeError,
			);
			await assert.rejects(
				() =>
					setPlanDiscountMode(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_OVERFLOW_DISC,
						discountMode: "on_selection",
					}),
				RangeError,
			);
		});
	});

	it("6. clinicFiscalQueries: PG18 valid balanceKopecks/balanceRub & RangeError on overflow", async () => {
		await withFixtureTenant(ORG_A, async (tx) => {
			const dto = await getClinicFiscalSettingsFromDb(ORG_A, tx);
			const box = dto.cashBoxes.find((b) => b.id === CASHBOX_A);
			assert.ok(box);
			assert.equal(box.balanceRub, 1500.5);
			assert.equal(Reflect.get(box, "balanceKopecks"), 150050);

			await tx
				.update(schema.cashBoxes)
				.set({ balanceKopecks: MAX_SAFE })
				.where(and(eq(schema.cashBoxes.id, CASHBOX_A), eq(schema.cashBoxes.organizationId, ORG_A)));
			const dtoMax = await getClinicFiscalSettingsFromDb(ORG_A, tx);
			const boxMax = dtoMax.cashBoxes.find((b) => b.id === CASHBOX_A);
			assert.equal(Reflect.get(boxMax ?? {}, "balanceKopecks"), Number.MAX_SAFE_INTEGER);

			await tx
				.update(schema.cashBoxes)
				.set({ balanceKopecks: 0n })
				.where(and(eq(schema.cashBoxes.id, CASHBOX_A), eq(schema.cashBoxes.organizationId, ORG_A)));
			const dtoZero = await getClinicFiscalSettingsFromDb(ORG_A, tx);
			const boxZero = dtoZero.cashBoxes.find((b) => b.id === CASHBOX_A);
			assert.equal(boxZero?.balanceRub, 0);

			await tx
				.update(schema.cashBoxes)
				.set({ balanceKopecks: OVERFLOW_POS })
				.where(and(eq(schema.cashBoxes.id, CASHBOX_A), eq(schema.cashBoxes.organizationId, ORG_A)));
			await assert.rejects(
				() => getClinicFiscalSettingsFromDb(ORG_A, tx),
				RangeError,
			);

			await tx
				.update(schema.cashBoxes)
				.set({ balanceKopecks: 150050n })
				.where(and(eq(schema.cashBoxes.id, CASHBOX_A), eq(schema.cashBoxes.organizationId, ORG_A)));
		});
	});
});
