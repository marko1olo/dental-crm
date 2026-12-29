import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../../db/rls.js";
import {
	appointments,
	bonusTransactions,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	interBranchClearingEntries,
	organizations,
	patientAbonements,
	patientBonusBalances,
	patients,
	payments,
	users,
} from "../../../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../../../tests/support/fixtureOrganizations.js";
import {
	AbonementDomainError,
	createPatientAbonement,
	listPatientAbonements,
	redeemPatientAbonementUnit,
	refundPatientAbonementZoZpp,
	reverseAbonementUsageOnVisitCancel,
} from "../../abonementService.js";
import {
	assertCashBoxAllowedForMethod,
	computePendingBonusUnlockAmount,
	computeRedeemedRevenueAllocation,
	computeRefundBonusState,
	computeZoZppBonusClawbackSplit,
	parseAbonementStatusFilter,
	toDbPaymentMethod,
} from "../abonement.pure.js";

const FIXTURE = "abonementModules6G";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const ORG_OTHER_ID = fixtureUuid(FIXTURE, 2);
const CLINIC_1_ID = fixtureUuid(FIXTURE, 3);
const CLINIC_2_SAME_INN_ID = fixtureUuid(FIXTURE, 4);
const CLINIC_3_DIFF_INN_ID = fixtureUuid(FIXTURE, 5);
const DOCTOR_ID = fixtureUuid(FIXTURE, 6);
const PATIENT_ID = fixtureUuid(FIXTURE, 7);
const CASHBOX_MAIN_ID = fixtureUuid(FIXTURE, 8);
const CASHBOX_CARD_ID = fixtureUuid(FIXTURE, 9);

describe("abonementModules 6G: pure kopeck BigInt math & PG18 lifecycle under STRICT_TENANT_DB_TRAP", () => {
	before(async () => {
		process.env.DENTE_STRICT_TENANT_DB_TRAP = "1";
		await purgeFixtureOrganizations([ORG_ID, ORG_OTHER_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Abonement 6G Network",
				inn: "7701234567",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_1_ID,
					organizationId: ORG_ID,
					name: "Филиал Продажи",
					legalInn: "7701234567",
					timezone: "Europe/Moscow",
				},
				{
					id: CLINIC_2_SAME_INN_ID,
					organizationId: ORG_ID,
					name: "Филиал Списания (тот же ИНН)",
					legalInn: "7701234567",
					timezone: "Europe/Moscow",
				},
				{
					id: CLINIC_3_DIFF_INN_ID,
					organizationId: ORG_ID,
					name: "Филиал Другой ИНН",
					legalInn: "7709999999",
					timezone: "Europe/Moscow",
				},
			]);
			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				fullName: "Доктор Терапевтов",
				email: "doc.ab6g@dente.local",
				role: "doctor",
				passwordHash: "synthetic-hash-ab6g",
			});
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Абонементов",
				phone: "+79005551122",
			});
			await tx.insert(cashBoxes).values([
				{
					id: CASHBOX_MAIN_ID,
					organizationId: ORG_ID,
					name: "Наличная касса",
					type: "main",
					isCashless: false,
					balanceKopecks: 500_000n,
				},
				{
					id: CASHBOX_CARD_ID,
					organizationId: ORG_ID,
					name: "Эквайринг",
					type: "cashless",
					isCashless: true,
					balanceKopecks: 0n,
				},
			]);
			await tx.insert(cashBoxShifts).values({
				organizationId: ORG_ID,
				cashBoxId: CASHBOX_CARD_ID,
				openedByUserId: DOCTOR_ID,
				status: "open",
				startBalanceKopecks: 0n,
			});
		});

		await withFixtureTenant(ORG_OTHER_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_OTHER_ID,
				name: "Чужая Клиника",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID, ORG_OTHER_ID]);
	});

	test("pure allocation preserves exact kopeck sum on last unit and rejects cash main box for card", () => {
		const mid = computeRedeemedRevenueAllocation({
			remainingUnitsBefore: 3,
			unitsToDeduct: 1,
			unitAllocatedKopecks: 333_333n,
			lastUnitAllocatedKopecks: 333_334n,
		});
		assert.equal(mid.allocatedBig, 333_333n);
		assert.equal(mid.nextStatus, "active");

		const tail = computeRedeemedRevenueAllocation({
			remainingUnitsBefore: 1,
			unitsToDeduct: 1,
			unitAllocatedKopecks: 333_333n,
			lastUnitAllocatedKopecks: 333_334n,
		});
		assert.equal(tail.allocatedBig, 333_334n);
		assert.equal(tail.allocatedRevenueKopecks, 333_334);
		assert.equal(tail.nextStatus, "exhausted");
		assert.equal(mid.allocatedBig * 2n + tail.allocatedBig, 1_000_000n);

		assert.throws(
			() =>
				assertCashBoxAllowedForMethod(
					{
						id: CASHBOX_MAIN_ID,
						organizationId: ORG_ID,
						name: "main",
						type: "main",
						balanceKopecks: 0n,
						isMain: true,
						isCashless: false,
						kkmModel: null,
						kkmSerialNumber: null,
						kkmActive: false,
						isLocked: false,
						displayOrder: 1,
						branchId: null,
						createdAt: new Date(),
						updatedAt: new Date(),
					},
					"card",
				),
			(err: unknown) =>
				err instanceof AbonementDomainError &&
				err.code === "InvalidCashboxForRefundMethod",
		);

		assert.equal(toDbPaymentMethod("sbp"), "online");
		assert.equal(parseAbonementStatusFilter("refunded"), "refunded");
		assert.equal(parseAbonementStatusFilter("bogus"), null);

		const unlocked = computePendingBonusUnlockAmount({
			earnedBonusPoints: 500n,
			totalUnits: 5,
			unitsToDeduct: 2,
			newRemainingUnits: 3,
			currentPendingRaw: "500.00",
			currentActiveRaw: "10.00",
		});
		assert.equal(unlocked.unlockAmount, 200);
		assert.equal(unlocked.nextActiveBalance, 210);

		const refundState = computeRefundBonusState({
			pendingPointsRaw: "300.00",
			activePointsRaw: "50.00",
			earnedBonusPoints: 500n,
		});
		assert.equal(refundState.spentEarnedBonusPoints, 150);

		const clawback = computeZoZppBonusClawbackSplit({
			pendingPts: 100,
			activePts: 80,
			bonusPointsToClawback: 150,
			bonusClawbackPolicy: "bonus_debt_only",
		});
		assert.equal(clawback.nextPendingPts, 0);
		assert.equal(clawback.nextActivePts, 30);
	});

	test("PG18 sale -> cross-branch redeem -> cross-INN shield -> ZoZPP refund -> visit cancel reversal", async () => {
		const created = await createPatientAbonement(
			ORG_ID,
			{
				patientId: PATIENT_ID,
				sellingClinicId: CLINIC_1_ID,
				title: "Гигиена 5 визитов",
				totalUnits: 5,
				purchasePriceKopecks: 1_000_000,
				listPricePerUnitKopecks: 250_000,
				paymentMethod: "card",
				allowFamilyMembers: false,
				earnedBonusPoints: 500,
			},
			undefined,
			DOCTOR_ID,
		);
		assert.ok(created);
		assert.equal(created.purchasePriceKopecks, 1_000_000n);
		assert.equal(created.unitAllocatedKopecks, 200_000n);
		assert.equal(created.remainingUnits, 5);

		// Tenant isolation check on list
		const otherOrgList = await withTenantReadCtx(ORG_OTHER_ID, (tx) =>
			listPatientAbonements(tx, ORG_OTHER_ID, { patientId: PATIENT_ID }),
		);
		assert.equal(otherOrgList.length, 0);

		const ownList = await withTenantReadCtx(ORG_ID, (tx) =>
			listPatientAbonements(tx, ORG_ID, { status: "active" }),
		);
		assert.equal(ownList.length, 1);

		// Cross-INN redeem must throw 409 CrossInnFiscalShield
		await assert.rejects(
			() =>
				redeemPatientAbonementUnit(ORG_ID, created.id, {
					redeemingClinicId: CLINIC_3_DIFF_INN_ID,
					doctorUserId: DOCTOR_ID,
					unitsToDeduct: 1,
				}),
			(err: unknown) =>
				err instanceof AbonementDomainError &&
				err.statusCode === 409 &&
				err.code === "CrossInnFiscalShield",
		);

		// Same-INN cross-branch redeem posts clearing & unlocks 100 pending bonus points
		const redeemed = await redeemPatientAbonementUnit(
			ORG_ID,
			created.id,
			{
				redeemingClinicId: CLINIC_2_SAME_INN_ID,
				doctorUserId: DOCTOR_ID,
				unitsToDeduct: 1,
				idempotencyKey: `idem-${randomUUID()}`,
			},
			undefined,
			new Date(),
			DOCTOR_ID,
		);
		assert.equal(redeemed.remainingUnits, 4);
		assert.equal(redeemed.allocatedRevenueKopecks, 200_000);
		assert.ok(redeemed.clearingEntryId);

		const [balAfterRedeem] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientBonusBalances)
				.where(eq(patientBonusBalances.patientId, PATIENT_ID))
				.limit(1),
		);
		assert.equal(Number(balAfterRedeem?.pendingPoints), 400);
		assert.equal(Number(balAfterRedeem?.activePoints), 100);

		// Card abonement refund cannot route into cash 'main' box
		await assert.rejects(
			() =>
				refundPatientAbonementZoZpp(ORG_ID, created.id, {
					calculationMode: "pro_rata_package_price",
					bonusClawbackPolicy: "bonus_debt_only",
					cashBoxId: CASHBOX_MAIN_ID,
				}),
			(err: unknown) =>
				err instanceof AbonementDomainError &&
				err.code === "InvalidCashboxForRefundMethod",
		);

		// Valid ZoZPP refund routes to cashless box and marks status='refunded'
		const refund = await refundPatientAbonementZoZpp(
			ORG_ID,
			created.id,
			{
				calculationMode: "pro_rata_package_price",
				bonusClawbackPolicy: "bonus_debt_only",
			},
			undefined,
			DOCTOR_ID,
		);
		assert.equal(refund.status, "refunded");
		assert.equal(refund.cashBoxId, CASHBOX_CARD_ID);
		assert.equal(refund.netCashRefundKopecks, 800_000);

		const bonusAuditRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					type: bonusTransactions.type,
					createdById: bonusTransactions.createdById,
				})
				.from(bonusTransactions)
				.where(eq(bonusTransactions.organizationId, ORG_ID)),
		);
		for (const txType of ["abonement_pending", "abonement_unlock", "refund_clawback"] as const) {
			const row = bonusAuditRows.find((r) => r.type === txType);
			assert.equal(row?.createdById, DOCTOR_ID, `Expected createdById=${DOCTOR_ID} for ${txType}`);
		}

		const [refundPayment] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(payments)
				.where(eq(payments.id, refund.refundPaymentId ?? ""))
				.limit(1),
		);
		assert.equal(refundPayment?.status, "refunded");
		assert.equal(refundPayment?.amountKopecks, -800_000n);

		const ops = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.cashBoxId, CASHBOX_CARD_ID)),
		);
		assert.equal(ops.length, 2);

		// Visit cancel reversal restores remaining units and reverses clearing entry
		const ab2 = await createPatientAbonement(ORG_ID, {
			patientId: PATIENT_ID,
			sellingClinicId: CLINIC_1_ID,
			title: "Абонемент отмены 6G",
			totalUnits: 2,
			purchasePriceKopecks: 300_000,
			listPricePerUnitKopecks: 150_000,
			paymentMethod: "cash",
			allowFamilyMembers: false,
			earnedBonusPoints: 0,
		});
		assert.ok(ab2);

		const cancelApptId = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(appointments).values({
				id: cancelApptId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOCTOR_ID,
				startsAt: new Date(Date.now() + 3_600_000),
				endsAt: new Date(Date.now() + 7_200_000),
				status: "planned",
			});
		});

		const redeemed2 = await redeemPatientAbonementUnit(ORG_ID, ab2.id, {
			redeemingClinicId: CLINIC_2_SAME_INN_ID,
			doctorUserId: DOCTOR_ID,
			appointmentId: cancelApptId,
			unitsToDeduct: 2,
		});
		assert.equal(redeemed2.status, "exhausted");
		assert.ok(redeemed2.clearingEntryId);

		const reversed = await withTenantWriteCtx(ORG_ID, (tx) =>
			reverseAbonementUsageOnVisitCancel(tx, ORG_ID, {
				appointmentId: cancelApptId,
				reason: "patient_cancelled",
			}),
		);
		assert.equal(reversed, 1);

		const [restoredAb] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ab2.id))
				.limit(1),
		);
		assert.equal(restoredAb?.remainingUnits, 2);
		assert.equal(restoredAb?.status, "active");

		const [reversedClearing] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select()
				.from(interBranchClearingEntries)
				.where(eq(interBranchClearingEntries.id, redeemed2.clearingEntryId ?? ""))
				.limit(1),
		);
		assert.equal(reversedClearing?.status, "reversed");
	});
});
