/**
 * apps/api/src/tests/demo/demoTreatmentPlanItemsSeeder.test.ts
 *
 * Real PG18 integration test for demo treatment plan items seeding:
 * 1. Primary plan + 7 analytics history plans all receive treatment_plan_items_new rows.
 * 2. loadTreatmentPlansForPatient returns > 0 items for EVERY plan, and exact BigInt kopeck
 *    sums match treatment_plans.total_price_kopecks & numeric total_price (0 float / 100 drift).
 * 3. Primary plan links treatment_items.treatment_plan_item_id -> 4 completed items with visitId.
 * 4. Re-running writePatientTreatmentPlan + seedDemoAnalyticsHistory is 100% idempotent (0 duplicates).
 * 5. Sum mismatch fails fast instead of seeding inconsistent plan totals.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { basisPointsFromPercent, parseKopecks, percentageOfKopecksBigInt } from "@dental/shared";
import { eq } from "drizzle-orm";
import {
	appointments,
	chairs,
	clinics,
	doctorShiftRosters,
	labOrders,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	treatmentPlanStages,
	users,
	visits,
} from "../../db/schema.js";
import { loadTreatmentPlansForPatient } from "../../routes/odontogram/planHelpers.js";
import { seedDemoAnalyticsHistory } from "../../services/demo/deepSeeder/demoAnalyticsHistorySeeder.js";
import {
	PRIMARY_DEMO_PLAN_ITEMS,
	PRIMARY_DEMO_PLAN_TOTAL_KOPECKS,
	seedDemoPlanItemsIfMissing,
} from "../../services/demo/deepSeeder/demoPlanItemsSeeder.js";
import {
	writePatientTreatmentItems,
	writePatientTreatmentPlan,
} from "../../services/demo/deepSeeder/timelineModules/timelineDbWriter.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

describe("Demo Treatment Plan Items Seeder (PG18 + loadTreatmentPlansForPatient)", () => {
	it("seeds exact kopeck-balanced treatment_plan_items_new for all 8 plans, links progress, and stays idempotent on rerun", async () => {
		const orgId = fixtureUuid("demoPlanItems", 1);
		const clinicId = fixtureUuid("demoPlanItems", 18);
		const chair1Id = fixtureUuid("demoPlanItems", 2);
		const chair2Id = fixtureUuid("demoPlanItems", 3);
		const chair3Id = fixtureUuid("demoPlanItems", 4);
		const docTherapistId = fixtureUuid("demoPlanItems", 5);
		const docOrthoId = fixtureUuid("demoPlanItems", 6);
		const docOrthopedistId = fixtureUuid("demoPlanItems", 7);
		const docSurgeonId = fixtureUuid("demoPlanItems", 8);
		const docOwnerId = fixtureUuid("demoPlanItems", 9);
		const p0Id = fixtureUuid("demoPlanItems", 10);
		const p1Id = fixtureUuid("demoPlanItems", 11);
		const p2Id = fixtureUuid("demoPlanItems", 12);
		const p3Id = fixtureUuid("demoPlanItems", 13);
		const apptId = fixtureUuid("demoPlanItems", 14);
		const visitId = fixtureUuid("demoPlanItems", 15);
		const consultCatalogId = fixtureUuid("demoPlanItems", 16);
		const implantCatalogId = fixtureUuid("demoPlanItems", 17);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Демо План Позиции Тест",
				});
				await tx.insert(clinics).values({
					id: clinicId,
					organizationId: orgId,
					name: "Филиал Тест",
				});
				await tx.insert(chairs).values([
					{ id: chair1Id, organizationId: orgId, clinicId, name: "Кабинет 1" },
					{ id: chair2Id, organizationId: orgId, clinicId, name: "Кабинет 2" },
					{ id: chair3Id, organizationId: orgId, clinicId, name: "Кабинет 3" },
				]);
				await tx.insert(users).values([
					{ id: docTherapistId, organizationId: orgId, fullName: "Терапевт Тест", role: "doctor", isActive: true },
					{ id: docOrthopedistId, organizationId: orgId, fullName: "Ортопед Тест", role: "doctor", isActive: true },
					{ id: docOrthoId, organizationId: orgId, fullName: "Ортодонт Тест", role: "doctor", isActive: true },
					{ id: docSurgeonId, organizationId: orgId, fullName: "Хирург Тест", role: "doctor", isActive: true },
					{ id: docOwnerId, organizationId: orgId, fullName: "Владелец Тест", role: "owner", isActive: true },
				]);
				await tx.insert(patients).values([
					{ id: p0Id, organizationId: orgId, fullName: "Пациент Первый", phone: "+79000000001" },
					{ id: p1Id, organizationId: orgId, fullName: "Пациент Второй", phone: "+79000000002" },
					{ id: p2Id, organizationId: orgId, fullName: "Пациент Третий", phone: "+79000000003" },
					{ id: p3Id, organizationId: orgId, fullName: "Пациент Четвёртый", phone: "+79000000004" },
				]);
				await tx.insert(serviceCatalogItems).values([
					{
						id: consultCatalogId,
						organizationId: orgId,
						code: "B01.065.001",
						title: "Первичный приём терапевта",
						priceKopecks: 150000n,
						basePriceKopecks: 150000n,
						isActive: true,
					},
					{
						id: implantCatalogId,
						organizationId: orgId,
						code: "A16.07.054",
						title: "Внутрикостная дентальная имплантация",
						priceKopecks: 4500000n,
						basePriceKopecks: 4500000n,
						isActive: true,
					},
				]);
				await tx.insert(appointments).values({
					id: apptId,
					organizationId: orgId,
					patientId: p0Id,
					doctorUserId: docTherapistId,
					chairId: chair1Id,
					status: "completed",
					startsAt: new Date("2026-12-20T09:00:00Z"),
					endsAt: new Date("2026-12-20T10:00:00Z"),
					reason: "Терапевтический приём",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					patientId: p0Id,
					appointmentId: apptId,
					status: "signed",
				});

				// 1st run: seed primary plan + treatment items + 7 history plans
				const primaryPlanId = await writePatientTreatmentPlan(
					tx,
					orgId,
					{ id: p0Id, fullName: "Пациент Первый" },
					docTherapistId,
				);
				assert.ok(primaryPlanId, "Primary demo plan must be created");

				const createdTreatmentItems = await writePatientTreatmentItems(tx, {
					organizationId: orgId,
					p0Id,
					p1Id,
					p3Id,
					doctorUserId: docTherapistId,
					orthopedistUserId: docOrthopedistId,
					surgeonUserId: docSurgeonId,
					chair1Id,
					chair2Id,
					visitId,
					treatmentPlanId: primaryPlanId,
				});
				assert.equal(createdTreatmentItems.length, 8);

				const historySummary = await seedDemoAnalyticsHistory(tx, {
					organizationId: orgId,
					p0Id,
					p1Id,
					p2Id,
					p3Id,
					doctorUserId: docTherapistId,
					orthopedistUserId: docOrthopedistId,
					surgeonUserId: docSurgeonId,
					orthodontistUserId: docOrthoId,
					ownerUserId: docOwnerId,
					primaryChairId: chair1Id,
					chair2Id,
					chair3Id,
					primaryPlanId,
				});
				assert.equal(historySummary.plansAdded, 7);

				// Verify doctorShiftRosters and labOrders use real users.fullName (no hardcoded demo ФИО)
				const rosterRows = await tx
					.select({ doctorId: doctorShiftRosters.doctorId, doctorName: doctorShiftRosters.doctorName })
					.from(doctorShiftRosters)
					.where(eq(doctorShiftRosters.organizationId, orgId));
				assert.ok(rosterRows.length > 0, "Expected seeded doctor_shift_rosters rows");
				for (const r of rosterRows) {
					assert.ok(
						r.doctorName.endsWith("Тест"),
						`Roster doctorName must come from users.fullName, got "${r.doctorName}"`,
					);
				}
				const labOrderRows = await tx
					.select({ doctorName: labOrders.doctorName })
					.from(labOrders)
					.where(eq(labOrders.organizationId, orgId));
				assert.ok(labOrderRows.length > 0, "Expected seeded lab_orders rows");
				for (const lo of labOrderRows) {
					assert.equal(lo.doctorName, "Ортопед Тест");
				}

				// Verify split payments use exact integer BigInt kopeck math (cash + card === amountKopecks)
				const seededPayments = await tx
					.select({
						method: payments.method,
						amountKopecks: payments.amountKopecks,
						fiscalReceipt: payments.fiscalReceipt,
					})
					.from(payments)
					.where(eq(payments.organizationId, orgId));
				const splitPayments = seededPayments.filter((p) => p.method === "split");
				assert.ok(splitPayments.length > 0, "Expected at least one seeded split payment");
				for (const sp of splitPayments) {
					const receipt = sp.fiscalReceipt as { cashKopecks?: unknown; cardKopecks?: unknown } | null;
					assert.ok(receipt && typeof receipt.cashKopecks === "number" && typeof receipt.cardKopecks === "number");
					const expectedCashBig = percentageOfKopecksBigInt(sp.amountKopecks, basisPointsFromPercent(40));
					assert.equal(BigInt(receipt.cashKopecks), expectedCashBig);
					assert.equal(BigInt(receipt.cashKopecks) + BigInt(receipt.cardKopecks), sp.amountKopecks);
				}

				// Negative check: sum mismatch must throw
				await assert.rejects(
					() =>
						seedDemoPlanItemsIfMissing(tx, orgId, [
							{
								planId: fixtureUuid("demoPlanItems", 99),
								doctorId: docTherapistId,
								expectedTotalKopecks: PRIMARY_DEMO_PLAN_TOTAL_KOPECKS + 1n,
								items: PRIMARY_DEMO_PLAN_ITEMS,
							},
						]),
					/sum mismatch/,
				);

				// Verify DB totals & numeric string parity
				const dbPlans = await tx
					.select()
					.from(treatmentPlans)
					.where(eq(treatmentPlans.organizationId, orgId));
				assert.equal(dbPlans.length, 8);
				const expectedTotalByPlanId = new Map<string, bigint>();
				for (const p of dbPlans) {
					expectedTotalByPlanId.set(p.id, p.totalPriceKopecks);
					assert.equal(BigInt(parseKopecks(p.totalPrice)), p.totalPriceKopecks);
				}

				// Verify via canonical reader loadTreatmentPlansForPatient for all 4 patients (sequential on single tx)
				const allLoadedPlans: Awaited<ReturnType<typeof loadTreatmentPlansForPatient>> = [];
				for (const pid of [p0Id, p1Id, p2Id, p3Id]) {
					const patientPlans = await loadTreatmentPlansForPatient(pid, orgId, tx);
					allLoadedPlans.push(...patientPlans);
				}
				assert.equal(allLoadedPlans.length, 8);

				for (const plan of allLoadedPlans) {
					assert.ok(plan.items.length > 0, `Plan ${plan.id} (${plan.name}) must have items`);
					const sumKopecks = plan.items.reduce(
						(acc, item) =>
							acc +
							BigInt(item.priceKopecks) * BigInt(item.quantity) -
							BigInt(item.discountKopecks),
						0n,
					);
					const expected = expectedTotalByPlanId.get(plan.id);
					assert.equal(
						sumKopecks,
						expected,
						`Plan ${plan.name} items sum (${sumKopecks}) must equal plan total (${expected})`,
					);
				}

				// Primary plan progress link check (4 completed with visitId, 2 planned)
				const loadedPrimary = allLoadedPlans.find((p) => p.id === primaryPlanId);
				assert.ok(loadedPrimary);
				assert.equal(loadedPrimary.items.length, 6);
				assert.equal(loadedPrimary.items.filter((i) => i.isCompleted).length, 4);
				assert.equal(loadedPrimary.items.filter((i) => i.visitId === visitId).length, 4);
				assert.equal(loadedPrimary.items.filter((i) => !i.isCompleted).length, 2);
				// Catalog UUID priceId resolution check (B01.065.001)
				assert.equal(loadedPrimary.items[0]?.priceId, consultCatalogId);
				assert.equal(loadedPrimary.items[0]?.serviceCode, "B01.065.001");

				// Implant plan catalog UUID check (A16.07.054)
				const implantPlan = allLoadedPlans.find((p) => p.name.includes("имплантация"));
				assert.ok(implantPlan);
				assert.equal(implantPlan.items[0]?.priceId, implantCatalogId);

				// 2nd run idempotency check
				const stagesBefore = await tx
					.select({ id: treatmentPlanStages.id })
					.from(treatmentPlanStages)
					.where(eq(treatmentPlanStages.organizationId, orgId));
				const itemsBefore = await tx
					.select({ id: treatmentPlanItemsNew.id })
					.from(treatmentPlanItemsNew)
					.where(eq(treatmentPlanItemsNew.organizationId, orgId));
				assert.equal(stagesBefore.length, 8);
				assert.equal(itemsBefore.length, 37);

				const rerunPrimaryPlanId = await writePatientTreatmentPlan(
					tx,
					orgId,
					{ id: p0Id, fullName: "Пациент Первый" },
					docTherapistId,
				);
				assert.equal(rerunPrimaryPlanId, primaryPlanId);

				await seedDemoAnalyticsHistory(tx, {
					organizationId: orgId,
					p0Id,
					p1Id,
					p2Id,
					p3Id,
					doctorUserId: docTherapistId,
					orthopedistUserId: docOrthopedistId,
					surgeonUserId: docSurgeonId,
					orthodontistUserId: docOrthoId,
					ownerUserId: docOwnerId,
					primaryChairId: chair1Id,
					chair2Id,
					chair3Id,
					primaryPlanId,
				});

				const stagesAfter = await tx
					.select({ id: treatmentPlanStages.id })
					.from(treatmentPlanStages)
					.where(eq(treatmentPlanStages.organizationId, orgId));
				const itemsAfter = await tx
					.select({ id: treatmentPlanItemsNew.id })
					.from(treatmentPlanItemsNew)
					.where(eq(treatmentPlanItemsNew.organizationId, orgId));
				assert.equal(stagesAfter.length, 8, "Rerun must not duplicate stages");
				assert.equal(itemsAfter.length, 37, "Rerun must not duplicate treatment_plan_items_new");
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});
});
