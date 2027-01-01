/**
 * apps/api/src/tests/routes/batch413DoubleBillingImplantMergeDiarySign6G.test.ts
 *
 * Batch413 Red Team PG18 suite:
 * 1. planApprovedInvoiceService: 2 concurrent approve calls -> strictly 1 active patient_invoices row (pg_advisory_xact_lock).
 * 2. installationBillingAndOdontogram: repeat implantation dedup (same visit/invoice & open unpaid invoice) + concurrent calls
 *    + tooth_states mutation routed through applyToothStateMutation (concurrentLayers, previousState, previousSurfaces, version bump).
 * 3. cancelRejectedPlanTierLedgerItems: blocks switching when sibling tier has completed treatment_items or paid invoice (409),
 *    and voids unpaid sibling invoice when switching cleanly.
 * 4. odontogramStateMerge: isPathologyState moves cured pathology into curedConditions; Implant -> Crown preserves hasImplant: true.
 * 5. saveOrSignDiaryTx: editing locked signed diary archives previous diaryHash/PKCS#7/certSerial into visit_diary_revisions,
 *    clears cryptoSignaturePkcs7 with requiresResign: true, and preserves tooth number without duplicating consolidatedDiagnosis.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, inArray } from "drizzle-orm";
import { buildDeterministicGostCmsTestContainer } from "@dental/shared";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	toothStateHistory,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
	visitDiaries,
	visitDiaryRevisions,
	visits,
} from "../../db/schema.js";
import { linkBillingAndOdontogram } from "../../routes/clinicalImplants/installationBillingAndOdontogram.js";
import { executeSaveOrSignDiaryTx } from "../../routes/diary/crud/saveOrSignDiaryTx.js";
import {
	isPathologyState,
	resolveMergedToothState,
} from "../../routes/odontogram/odontogramStateMerge.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { cancelRejectedPlanTierLedgerItems } from "../../routes/treatmentPlan/handlers/mutations/planLedgerSync.js";
import { TreatmentPlanRouteError } from "../../routes/treatmentPlan/treatmentPlanRouteError.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch413-${randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 3);
const VISIT_IMPLANT_ID = fixtureUuid(NS, 4);
const VISIT_DIARY_ID = fixtureUuid(NS, 5);
const VISIT_MULTI_DIARY_ID = fixtureUuid(NS, 6);
const PLAN_RACE_ID = fixtureUuid(NS, 10);
const PLAN_GRP_COMPLETED_OLD = fixtureUuid(NS, 20);
const PLAN_GRP_COMPLETED_NEW = fixtureUuid(NS, 21);
const GRP_COMPLETED = fixtureUuid(NS, 22);
const PLAN_GRP_PAID_OLD = fixtureUuid(NS, 30);
const PLAN_GRP_PAID_NEW = fixtureUuid(NS, 31);
const GRP_PAID = fixtureUuid(NS, 32);
const PLAN_GRP_UNPAID_OLD = fixtureUuid(NS, 40);
const PLAN_GRP_UNPAID_NEW = fixtureUuid(NS, 41);
const GRP_UNPAID = fixtureUuid(NS, 42);
const DIARY_LOCKED_ID = fixtureUuid(NS, 50);
const DIARY_MULTI_1_ID = fixtureUuid(NS, 51);
const DIARY_MULTI_2_ID = fixtureUuid(NS, 52);

const BASE_IMPLANT_INPUT = {
	patientId: PATIENT_ID,
	toothNumberFdi: 46,
	implantBrand: "Osstem",
	implantDiameterMm: 4.0,
	implantLengthMm: 10.0,
	finalInsertionTorqueNcm: 35,
	isGuidedSurgery: false,
	boneDensityClass: "D2" as const,
	connectionType: "internal_hex" as const,
	implantConnectionType: "internal_hex" as const,
	corticalTapUsed: false,
	underdrillingUsed: false,
	torqueCurveSamples: [],
	operationPriceKopecks: "4500000",
};

describe("Batch413 — P0 Double Billing, Implant Merge, Diary Re-sign & Pathology Cure (PG18 6G)", () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Batch413 Тест",
			});
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Батч Тестов",
				role: "doctor",
				isActive: true,
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Батч Четыреста Тринадцать",
			});
			await tx.insert(visits).values([
				{ id: VISIT_IMPLANT_ID, organizationId: ORG_ID, patientId: PATIENT_ID, status: "draft", revision: 1 },
				{ id: VISIT_DIARY_ID, organizationId: ORG_ID, patientId: PATIENT_ID, status: "signed", revision: 1 },
				{ id: VISIT_MULTI_DIARY_ID, organizationId: ORG_ID, patientId: PATIENT_ID, status: "draft", revision: 1 },
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_RACE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "План конкурентного утверждения",
					status: "Approved",
					totalPriceKopecks: 1200000n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_GRP_COMPLETED_OLD,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Оптимум (выполнен)",
					status: "Approved",
					planGroupId: GRP_COMPLETED,
					totalPriceKopecks: 500000n,
				},
				{
					id: PLAN_GRP_COMPLETED_NEW,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Эконом (переключение)",
					status: "Active",
					planGroupId: GRP_COMPLETED,
					totalPriceKopecks: 300000n,
				},
				{
					id: PLAN_GRP_PAID_OLD,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Оптимум (оплачен)",
					status: "Approved",
					planGroupId: GRP_PAID,
					totalPriceKopecks: 800000n,
				},
				{
					id: PLAN_GRP_PAID_NEW,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Премиум (переключение)",
					status: "Active",
					planGroupId: GRP_PAID,
					totalPriceKopecks: 1400000n,
				},
				{
					id: PLAN_GRP_UNPAID_OLD,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Оптимум (неоплачен)",
					status: "Approved",
					planGroupId: GRP_UNPAID,
					totalPriceKopecks: 700000n,
				},
				{
					id: PLAN_GRP_UNPAID_NEW,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Эконом (новый активный)",
					status: "Active",
					planGroupId: GRP_UNPAID,
					totalPriceKopecks: 400000n,
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. planApprovedInvoiceService serializes 2 concurrent approve calls into strictly 1 active invoice", async () => {
		// Deterministic barrier right after SELECT ... FOR UPDATE on patient_invoices:
		// - With pg_advisory_xact_lock: TX-B blocks inside PG18 before SELECT; TX-A proceeds after 350ms, inserts & commits, then TX-B reads row #1.
		// - Without pg_advisory_xact_lock (M01): both TXs pass SELECT simultaneously with 0 rows, release the barrier, and both INSERT -> 2 rows!
		let arrivedAtSelect = 0;
		let releaseBarrier: (() => void) | undefined;
		const bothSelected = new Promise<void>((resolve) => {
			releaseBarrier = resolve;
		});
		const waitAtSelectBarrier = async <T>(rowsPromise: Promise<T>): Promise<T> => {
			const rows = await rowsPromise;
			arrivedAtSelect++;
			if (arrivedAtSelect >= 2) {
				releaseBarrier?.();
			} else {
				await Promise.race([
					bothSelected,
					new Promise<void>((resolve) => setTimeout(resolve, 350)),
				]);
			}
			return rows;
		};
		const wrapTxWithSelectBarrier = (baseTx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) =>
			new Proxy(baseTx, {
				get(target, prop, receiver) {
					if (prop === "select") {
						return (...args: unknown[]) => {
							const q = Reflect.apply(target.select, target, args);
							return new Proxy(q, {
								get(qt, qp, qr) {
									if (qp === "from") {
										return (table: unknown) => {
											const f = Reflect.apply(qt.from, qt, [table]);
											if (table !== patientInvoices) return f;
											return new Proxy(f, {
												get(ft, fp, fr) {
													if (fp === "where") {
														return (...wArgs: unknown[]) => {
															const w = Reflect.apply(ft.where, ft, wArgs);
															return new Proxy(w, {
																get(wt, wp, wr) {
																	if (wp === "orderBy") {
																		return (...oArgs: unknown[]) => {
																			const o = Reflect.apply(wt.orderBy, wt, oArgs);
																			return new Proxy(o, {
																				get(ot, op, or) {
																					if (op === "for") {
																						return (...fArgs: unknown[]) => {
																							const locked = Reflect.apply(ot.for, ot, fArgs);
																							return new Proxy(locked, {
																								get(lt, lp, lr) {
																									if (lp === "limit") {
																										return (n: number) =>
																											waitAtSelectBarrier(
																												Reflect.apply(lt.limit, lt, [n]),
																											);
																									}
																									return Reflect.get(lt, lp, lr);
																								},
																							});
																						};
																					}
																					return Reflect.get(ot, op, or);
																				},
																			});
																		};
																	}
																	return Reflect.get(wt, wp, wr);
																},
															});
														};
													}
													return Reflect.get(ft, fp, fr);
												},
											});
										};
									}
									return Reflect.get(qt, qp, qr);
								},
							});
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});

		const [invA, invB] = await Promise.all([
			withTenantWriteCtx(ORG_ID, (tx) =>
				createInvoiceForApprovedPlan(wrapTxWithSelectBarrier(tx), {
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					planId: PLAN_RACE_ID,
					planName: "План конкурентного утверждения",
					totalPriceKopecks: 1200000n,
					planDiscountKopecks: 0n,
				}),
			),
			withTenantWriteCtx(ORG_ID, (tx) =>
				createInvoiceForApprovedPlan(wrapTxWithSelectBarrier(tx), {
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					planId: PLAN_RACE_ID,
					planName: "План конкурентного утверждения",
					totalPriceKopecks: 1200000n,
					planDiscountKopecks: 0n,
				}),
			),
		]);

		assert.equal(invA.id, invB.id, "Both concurrent calls must resolve to the exact same invoice");
		assert.equal(invA.totalAmountRub, 12000);

		const rows = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientInvoices)
				.where(
					and(
						eq(patientInvoices.organizationId, ORG_ID),
						eq(patientInvoices.treatmentPlanId, PLAN_RACE_ID),
					),
				),
		);
		assert.equal(rows.length, 1, "PG18 must persist strictly 1 invoice for PLAN_RACE_ID");
	});

	test("2. installationBillingAndOdontogram deduplicates repeat tooth billing (visit & concurrent) and uses applyToothStateMutation", async () => {
		// Seed tooth 46 with prior pathology, concurrentLayers, surfaces, and version=2
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(toothStates).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				toothNumber: 46,
				state: "Caries",
				surfaces: ["occlusal", "distal"],
				clinicalData: {
					concurrentLayers: [{ state: "Calculus" }, { state: "Caries", surfaces: ["occlusal", "distal"] }],
					customTag: "keep-me",
				},
				notes: "Предыдущая отметка",
				version: 2,
			});
		});

		// First implant on tooth 46 with visitId
		const first46 = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogram(
				tx,
				ORG_ID,
				{ ...BASE_IMPLANT_INPUT, visitId: VISIT_IMPLANT_ID, toothNumberFdi: 46 },
				12000,
				3000,
				"LOT-46-A",
				74,
				"two_stage",
				DOCTOR_ID,
			),
		);
		assert.equal(first46.invoiceCreated, true);
		assert.equal(first46.duplicateBillingSkipped, undefined);
		assert.ok(first46.invoiceId);

		// Repeat implant call for SAME tooth 46 & SAME visitId -> NO duplicate bill!
		const repeat46 = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogram(
				tx,
				ORG_ID,
				{ ...BASE_IMPLANT_INPUT, visitId: VISIT_IMPLANT_ID, toothNumberFdi: 46 },
				12000,
				3000,
				"LOT-46-B",
				75,
				"two_stage",
				DOCTOR_ID,
			),
		);
		assert.equal(repeat46.duplicateBillingSkipped, true);
		assert.equal(repeat46.invoiceCreated, false);
		assert.equal(repeat46.invoiceId, first46.invoiceId);
		assert.ok(repeat46.messageRu?.includes("пропущено"));

		// Different tooth 47 in SAME visitId -> billed cleanly onto same invoice
		const first47 = await withTenantWriteCtx(ORG_ID, (tx) =>
			linkBillingAndOdontogram(
				tx,
				ORG_ID,
				{ ...BASE_IMPLANT_INPUT, visitId: VISIT_IMPLANT_ID, toothNumberFdi: 47 },
				12000,
				3000,
				"LOT-47-A",
				76,
				"two_stage",
				DOCTOR_ID,
			),
		);
		assert.equal(first47.duplicateBillingSkipped, undefined);
		assert.equal(first47.invoiceId, first46.invoiceId);

		// Concurrent calls for tooth 36 with visitId=null, invoiceId=null -> strictly 1 open invoice + 1 item
		const [c36a, c36b] = await Promise.all([
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogram(
					tx,
					ORG_ID,
					{ ...BASE_IMPLANT_INPUT, visitId: null, invoiceId: null, toothNumberFdi: 36 },
					12000,
					3000,
					"LOT-36-A",
					72,
					"two_stage",
					DOCTOR_ID,
				),
			),
			withTenantWriteCtx(ORG_ID, (tx) =>
				linkBillingAndOdontogram(
					tx,
					ORG_ID,
					{ ...BASE_IMPLANT_INPUT, visitId: null, invoiceId: null, toothNumberFdi: 36 },
					12000,
					3000,
					"LOT-36-B",
					73,
					"two_stage",
					DOCTOR_ID,
				),
			),
		]);
		assert.equal(c36a.invoiceId, c36b.invoiceId);
		assert.equal(
			[c36a.duplicateBillingSkipped === true, c36b.duplicateBillingSkipped === true].filter(Boolean).length,
			1,
			"Exactly one of two concurrent calls for tooth 36 must be skipped as duplicate",
		);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [visitInv] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, first46.invoiceId!));
			assert.equal(visitInv?.totalPriceKopecks, 9000000n, "46 + 47 = 90 000 ₽ (no double charge on 46)");

			const visitInvItems = await tx
				.select()
				.from(invoiceItems)
				.where(eq(invoiceItems.invoiceId, first46.invoiceId!));
			assert.equal(visitInvItems.length, 2);

			const tItems46 = await tx
				.select()
				.from(treatmentItems)
				.where(
					and(
						eq(treatmentItems.organizationId, ORG_ID),
						eq(treatmentItems.visitId, VISIT_IMPLANT_ID),
						eq(treatmentItems.toothCode, "46"),
					),
				);
			assert.equal(tItems46.length, 1);

			const items36 = await tx
				.select()
				.from(invoiceItems)
				.where(
					and(
						eq(invoiceItems.organizationId, ORG_ID),
						eq(invoiceItems.toothCode, "36"),
					),
				);
			assert.equal(items36.length, 1);

			// Verify applyToothStateMutation preserved concurrentLayers, previousState/previousSurfaces & version bump
			const [tooth46] = await tx
				.select()
				.from(toothStates)
				.where(
					and(
						eq(toothStates.organizationId, ORG_ID),
						eq(toothStates.patientId, PATIENT_ID),
						eq(toothStates.toothNumber, 46),
					),
				);
			assert.equal(tooth46?.state, "Implant");
			assert.equal(tooth46?.version, 4, "2 -> 3 (first) -> 4 (repeat)");
			const clin46 = tooth46?.clinicalData as Record<string, unknown> | null;
			assert.equal(clin46?.hasImplant, true);
			assert.equal(clin46?.customTag, "keep-me");
			assert.ok(Array.isArray(clin46?.concurrentLayers), "concurrentLayers must be preserved");
			assert.deepEqual(clin46?.curedConditions, ["Calculus", "Caries"]);

			const history46 = await tx
				.select()
				.from(toothStateHistory)
				.where(
					and(
						eq(toothStateHistory.organizationId, ORG_ID),
						eq(toothStateHistory.patientId, PATIENT_ID),
						eq(toothStateHistory.toothNumber, 46),
					),
				);
			assert.equal(history46.length, 2);
			assert.ok(history46.some((h) => h.previousState === "Caries" && Array.isArray(h.previousSurfaces)));
		});
	});

	test("3. cancelRejectedPlanTierLedgerItems blocks completed/paid sibling tiers (409) and voids unpaid sibling invoice", async () => {
		const invPaidId = fixtureUuid(NS, 61);
		const invUnpaidId = fixtureUuid(NS, 62);
		const itemCompletedId = fixtureUuid(NS, 63);
		const itemUnpaidId = fixtureUuid(NS, 64);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentItems).values([
				{
					id: itemCompletedId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_GRP_COMPLETED_OLD,
					title: "Пломба по старому тарифу",
					priceKopecks: 500000n,
					unitPriceKopecks: 500000n,
					quantity: "1",
					status: "completed",
				},
				{
					id: itemUnpaidId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_GRP_UNPAID_OLD,
					visitId: null,
					title: "Консультация по старому тарифу",
					priceKopecks: 700000n,
					unitPriceKopecks: 700000n,
					quantity: "1",
					status: "approved",
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: invPaidId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_GRP_PAID_OLD,
					totalPriceKopecks: 800000n,
					status: "issued",
				},
				{
					id: invUnpaidId,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanId: PLAN_GRP_UNPAID_OLD,
					totalPriceKopecks: 700000n,
					status: "issued",
					version: 1,
				},
			]);
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				invoiceId: invPaidId,
				amountKopecks: 300000n,
				method: "card",
				status: "paid",
			});
		});

		// Case A: completed item on sibling tier -> 409 PlanTierHasCompletedItems
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					cancelRejectedPlanTierLedgerItems(tx, {
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						approvedPlanId: PLAN_GRP_COMPLETED_NEW,
						planGroupId: GRP_COMPLETED,
					}),
				),
			(err: unknown) =>
				err instanceof TreatmentPlanRouteError &&
				err.statusCode === 409 &&
				err.errorCode === "PlanTierHasCompletedItems",
		);

		// Case B: paid payment on sibling invoice -> 409 PlanTierHasPaidInvoice
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_ID, (tx) =>
					cancelRejectedPlanTierLedgerItems(tx, {
						organizationId: ORG_ID,
						patientId: PATIENT_ID,
						approvedPlanId: PLAN_GRP_PAID_NEW,
						planGroupId: GRP_PAID,
					}),
				),
			(err: unknown) =>
				err instanceof TreatmentPlanRouteError &&
				err.statusCode === 409 &&
				err.errorCode === "PlanTierHasPaidInvoice",
		);

		// Case C: unpaid sibling invoice -> voided, plan Rejected, unstarted item cancelled
		const cancelledCount = await withTenantWriteCtx(ORG_ID, (tx) =>
			cancelRejectedPlanTierLedgerItems(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				approvedPlanId: PLAN_GRP_UNPAID_NEW,
				planGroupId: GRP_UNPAID,
			}),
		);
		assert.equal(cancelledCount, 1);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [oldPlanCompleted] = await tx
				.select()
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_GRP_COMPLETED_OLD));
			assert.equal(oldPlanCompleted?.status, "Approved", "Blocked tier switch must keep old plan Approved");

			const [oldInvPaid] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, invPaidId));
			assert.equal(oldInvPaid?.status, "issued", "Paid sibling invoice must stay untouched");

			const [oldInvUnpaid] = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.id, invUnpaidId));
			assert.equal(oldInvUnpaid?.status, "voided", "Unpaid sibling invoice must be voided");
			assert.equal(oldInvUnpaid?.version, 2);
			assert.equal(oldInvUnpaid?.isSynced, false);

			const [oldPlanUnpaid] = await tx
				.select()
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_GRP_UNPAID_OLD));
			assert.equal(oldPlanUnpaid?.status, "Rejected");
			assert.equal(oldPlanUnpaid?.alternativeStatus, "declined");
		});
	});

	test("4. odontogramStateMerge records curedConditions via isPathologyState and preserves hasImplant on Implant -> Crown", () => {
		assert.equal(isPathologyState("caries"), true);
		assert.equal(isPathologyState("periodontitis_mild"), true);
		assert.equal(isPathologyState("defective_restoration"), true);
		assert.equal(isPathologyState("filled + caries"), true);
		assert.equal(isPathologyState("healthy"), false);
		assert.equal(isPathologyState("missing"), false);
		assert.equal(isPathologyState("implant"), false);

		const now = new Date("2026-12-31T10:00:00.000Z");

		const cariesToFilled = resolveMergedToothState({
			toothNumber: 16,
			prev: {
				toothNumber: 16,
				state: "Caries",
				surfaces: ["O"],
				notes: null,
				clinicalData: null,
				canalMeasurements: null,
				updatedAt: now,
				version: 1,
			},
			prevClinical: null,
			incomingClinicalData: null,
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: now,
			data: { toothNumbers: [16], state: "Filled", surfaces: ["O"] },
		});
		assert.deepEqual(cariesToFilled.effectiveClinicalData?.curedConditions, ["Caries"]);

		const perioToCrown = resolveMergedToothState({
			toothNumber: 26,
			prev: {
				toothNumber: 26,
				state: "Periodontitis_Mild",
				surfaces: null,
				notes: null,
				clinicalData: { conditions: ["Calculus"] },
				canalMeasurements: null,
				updatedAt: now,
				version: 1,
			},
			prevClinical: { conditions: ["Calculus"] },
			incomingClinicalData: null,
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: now,
			data: { toothNumbers: [26], state: "Crown" },
		});
		assert.deepEqual(perioToCrown.effectiveClinicalData?.curedConditions, [
			"Calculus",
			"Periodontitis_Mild",
		]);

		const missingToImplant = resolveMergedToothState({
			toothNumber: 36,
			prev: {
				toothNumber: 36,
				state: "Missing",
				surfaces: null,
				notes: null,
				clinicalData: null,
				canalMeasurements: null,
				updatedAt: now,
				version: 1,
			},
			prevClinical: null,
			incomingClinicalData: null,
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: now,
			data: { toothNumbers: [36], state: "Implant" },
		});
		assert.deepEqual(missingToImplant.effectiveClinicalData?.curedConditions, []);
		assert.equal(missingToImplant.effectiveClinicalData?.hasImplant, true);

		// Implant -> Crown keeps hasImplant: true even when prevClinical is null or incoming sets false
		const implantToCrownNoClin = resolveMergedToothState({
			toothNumber: 36,
			prev: {
				toothNumber: 36,
				state: "Implant",
				surfaces: ["implant_site"],
				notes: null,
				clinicalData: null,
				canalMeasurements: null,
				updatedAt: now,
				version: 2,
			},
			prevClinical: null,
			incomingClinicalData: null,
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: now,
			data: { toothNumbers: [36], state: "Crown" },
		});
		assert.equal(implantToCrownNoClin.effectiveClinicalData?.hasCrown, true);
		assert.equal(implantToCrownNoClin.effectiveClinicalData?.hasImplant, true);

		const implantToCrownExplicitClin = resolveMergedToothState({
			toothNumber: 37,
			prev: {
				toothNumber: 37,
				state: "Implant",
				surfaces: ["implant_site"],
				notes: null,
				clinicalData: { hasImplant: true },
				canalMeasurements: null,
				updatedAt: now,
				version: 2,
			},
			prevClinical: { hasImplant: true },
			incomingClinicalData: { hasImplant: false },
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: now,
			data: { toothNumbers: [37], state: "Crown" },
		});
		assert.equal(implantToCrownExplicitClin.effectiveClinicalData?.hasImplant, true);
		assert.equal(implantToCrownExplicitClin.effectiveClinicalData?.hasCrown, true);
	});

	test("5. saveOrSignDiaryTx archives locked PKCS#7/hash before clearing signature and preserves diagnosisTooth", async () => {
		const ukepCms1 = buildDeterministicGostCmsTestContainer({
			documentHashSha256Hex: "a".repeat(64),
			doctorFullName: "Доктор Батч Тестов",
			certificateSerialNumber: "7700AA11BB22",
			validFromIso: "2026-01-01T00:00:00.000Z",
			validToIso: new Date(Date.now() + 365 * 86_400_000).toISOString(),
		}).toString("base64");
		const v1Hash = "1".repeat(64);
		const lockedAt = new Date("2026-12-10T09:00:00.000Z");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(visitDiaries).values([
				{
					id: DIARY_LOCKED_ID,
					organizationId: ORG_ID,
					visitId: VISIT_DIARY_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Боль в зубе 36",
					anamnesis: "3 дня",
					statusLocalis: "Глубокая полость",
					diagnosisIcd10: "K04.0",
					diagnosisTooth: "36",
					treatmentDescription: "Эндодонтия",
					diaryHash: v1Hash,
					cryptoSignaturePkcs7: ukepCms1,
					isLocked: true,
					lockedAt,
					version: 1,
				},
				{
					id: DIARY_MULTI_1_ID,
					organizationId: ORG_ID,
					visitId: VISIT_MULTI_DIARY_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Зуб 36",
					diagnosisIcd10: "K04.5",
					diagnosisTooth: "36",
					isLocked: false,
					version: 1,
				},
				{
					id: DIARY_MULTI_2_ID,
					organizationId: ORG_ID,
					visitId: VISIT_MULTI_DIARY_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Зуб 46",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "46",
					isLocked: false,
					version: 1,
				},
			]);
		});

		// Edit signed diary WITHOUT diagnosisTooth in payload (must keep tooth 36, NOT duplicate!)
		const edited = await executeSaveOrSignDiaryTx({
			orgId: ORG_ID,
			userId: DOCTOR_ID,
			data: {
				visitId: VISIT_DIARY_ID,
				patientId: PATIENT_ID,
				status: "draft",
				complaint: "Уточнённая жалоба в зубе 36",
				diagnosisIcd10: "K04.5",
			},
		});
		assert.equal(edited.requiresResign, true);
		assert.ok(edited.draftHash && edited.draftHash !== v1Hash);

		// Edit unlocked multi-tooth diary
		const multiEdited = await executeSaveOrSignDiaryTx({
			orgId: ORG_ID,
			userId: DOCTOR_ID,
			data: {
				visitId: VISIT_MULTI_DIARY_ID,
				patientId: PATIENT_ID,
				status: "draft",
				diagnosisTooth: "46",
				diagnosisIcd10: "K02.1",
				complaint: "Обновлённая жалоба 46",
			},
		});
		assert.equal(multiEdited.requiresResign, false);

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [diaryAfter] = await tx
				.select()
				.from(visitDiaries)
				.where(eq(visitDiaries.id, DIARY_LOCKED_ID));
			assert.equal(diaryAfter?.isLocked, true);
			assert.equal(diaryAfter?.version, 2);
			assert.equal(diaryAfter?.diaryHash, edited.draftHash);
			assert.equal(diaryAfter?.cryptoSignaturePkcs7, null, "Old PKCS#7 signature must NOT stay attached to modified hash");

			const revs = await tx
				.select()
				.from(visitDiaryRevisions)
				.where(eq(visitDiaryRevisions.diaryId, DIARY_LOCKED_ID));
			assert.equal(revs.length, 1);
			assert.equal(revs[0]?.previousVersion, 1);
			assert.equal(revs[0]?.previousDiaryHash, v1Hash);
			assert.equal(revs[0]?.newDiaryHash, edited.draftHash);
			assert.equal(revs[0]?.previousCryptoSignaturePkcs7, ukepCms1);
			assert.equal(revs[0]?.previousCertSerial, "7700AA11BB22");
			assert.equal(revs[0]?.prevRevisionChainHash, null);
			assert.match(revs[0]?.revisionChainHash ?? "", /^[0-9a-f]{64}$/);
			assert.equal(revs[0]?.previousSignedAt?.getTime(), lockedAt.getTime());

			const [singleVisit] = await tx
				.select({ diagnosis: visits.diagnosis })
				.from(visits)
				.where(eq(visits.id, VISIT_DIARY_ID));
			assert.equal(singleVisit?.diagnosis, "K04.5 | Зуб 36");

			const [multiVisit] = await tx
				.select({ diagnosis: visits.diagnosis })
				.from(visits)
				.where(eq(visits.id, VISIT_MULTI_DIARY_ID));
			assert.ok(multiVisit?.diagnosis?.includes("K04.5 (36)"));
			assert.ok(multiVisit?.diagnosis?.includes("K02.1 (46)"));

			const lockedCheck = await tx
				.select({ id: treatmentItems.id })
				.from(treatmentItems)
				.where(inArray(treatmentItems.organizationId, [ORG_ID]));
			assert.ok(lockedCheck.length >= 1);
		});
	});
});
