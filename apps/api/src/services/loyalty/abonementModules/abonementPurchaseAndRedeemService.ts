import {
	computeAbonementUnitAllocations,
	type CreatePatientAbonementBody,
	isExpiredInClinicTimeZone,
	type RedeemAbonementBody,
	resolveValidIanaTimeZone,
} from "@dental/shared";
import { and, eq, gte, sql } from "drizzle-orm";
import { type TenantDb, withTenantWriteCtx } from "../../../db/rls.js";
import {
	fiscalReceiptQueue,
	patientAbonements,
	patientAbonementUsages,
} from "../../../db/schema.js";
import { toBigIntKopecks } from "../../../lib/moneyBigint.js";
import { clinicTimeZone } from "../../reports/managerReports/timezone.js";
import {
	buildRedeemOffsetFiscalPayload,
	buildSaleFiscalPayload,
	computeRedeemedRevenueAllocation,
	toDbPaymentMethod,
} from "./abonement.pure.js";
import {
	AbonementDomainError,
	type AbonementRow,
	type ListPatientAbonementsFilters,
	type RedeemPatientAbonementResult,
} from "./abonement.types.js";
import {
	lockPendingBonusOnPurchaseInTx,
	unlockProportionalBonusOnRedeemInTx,
} from "./abonementBonusRepo.js";
import {
	postAbonementCashIncomeInTx,
	resolveTargetCashBoxForMethodInTx,
} from "./abonementCashboxRepo.js";
import {
	insertInterBranchClearingInTx,
	insertPaymentAndFiscalReceiptInTx,
	listPatientAbonementsInTx,
	lockAbonementForUpdateInTx,
} from "./abonementLedgerRepo.js";
import {
	assertFamilyAccessInTx,
	assertPatientExistsInTx,
	assertSellingClinicAndInnInTx,
	lockClinicsAndVerifyInnInTx,
} from "./abonementValidationRepo.js";

/**
 * Sells a prepaid abonement package with 0 RUB doctor salary accrued on purchase,
 * exact integer allocation invariant, 54-FZ prepayment receipt, and pending bonus locking.
 */
export async function createPatientAbonement(
	orgId: string,
	input: CreatePatientAbonementBody,
	externalTx?: TenantDb,
): Promise<AbonementRow | undefined> {
	const run = async (tx: TenantDb) => {
		const { clinicId, sellingLegalInn } = await assertSellingClinicAndInnInTx(
			tx,
			orgId,
			input.sellingClinicId,
		);
		await assertPatientExistsInTx(tx, orgId, input.patientId);

		const { unitAllocatedKopecks, lastUnitAllocatedKopecks } =
			computeAbonementUnitAllocations(input.purchasePriceKopecks, input.totalUnits);

		const targetBox = await resolveTargetCashBoxForMethodInTx(
			tx,
			orgId,
			input.paymentMethod,
			input.cashBoxId,
		);

		const updatedBoxId: string | null = targetBox?.id ?? null;
		if (targetBox) {
			await postAbonementCashIncomeInTx(tx, {
				orgId,
				clinicId,
				patientId: input.patientId,
				targetBox,
				purchasePriceKopecks: input.purchasePriceKopecks,
				title: input.title,
			});
		}

		const clientMutationId =
			input.clientMutationId ?? `ab_buy:${orgId}:${input.patientId}:${Date.now()}`;
		const purchasePaymentId = await insertPaymentAndFiscalReceiptInTx(tx, {
			orgId,
			clinicId,
			patientId: input.patientId,
			amountKopecks: BigInt(input.purchasePriceKopecks),
			method: toDbPaymentMethod(input.paymentMethod),
			status: "paid",
			clientMutationId,
			note: `Аванс по абонементу: ${input.title}`,
			receiptClientMutationId: "ab_buy_receipt:{paymentId}",
			receiptType: "income",
			receiptPayloadJson: buildSaleFiscalPayload({
				purchasePriceKopecks: input.purchasePriceKopecks,
				title: input.title,
				sellingLegalInn,
			}),
		});

		const [abonement] = await tx
			.insert(patientAbonements)
			.values({
				organizationId: orgId,
				sellingClinicId: clinicId,
				sellingLegalInn,
				patientId: input.patientId,
				familyGroupId: input.familyGroupId ?? null,
				serviceCatalogItemId: input.serviceCatalogItemId ?? null,
				title: input.title,
				totalUnits: input.totalUnits,
				remainingUnits: input.totalUnits,
				purchasePriceKopecks: toBigIntKopecks(input.purchasePriceKopecks),
				unitAllocatedKopecks: toBigIntKopecks(unitAllocatedKopecks),
				lastUnitAllocatedKopecks: toBigIntKopecks(lastUnitAllocatedKopecks),
				listPricePerUnitKopecks: toBigIntKopecks(input.listPricePerUnitKopecks),
				paymentMethod: input.paymentMethod,
				cashBoxId: updatedBoxId,
				purchasePaymentId,
				earnedBonusPoints: toBigIntKopecks(input.earnedBonusPoints),
				allowFamilyMembers: input.allowFamilyMembers,
				status: "active",
				expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
			})
			.returning();

		if (input.earnedBonusPoints > 0 && abonement) {
			await lockPendingBonusOnPurchaseInTx(tx, {
				orgId,
				patientId: input.patientId,
				abonementId: abonement.id,
				purchasePaymentId,
				earnedBonusPoints: input.earnedBonusPoints,
				title: input.title,
			});
		}

		return abonement;
	};

	return externalTx ? run(externalTx) : withTenantWriteCtx(orgId, run);
}

/**
 * Redeems N units of an abonement at the redeeming clinic:
 * - Hard blocks 409 CrossInnFiscalShield if selling_legal_inn !== redeeming_legal_inn
 * - Posts inter_branch_clearing_entries (kind = 'advance_transfer') when clinic differs (same INN)
 * - Unlocks proportional pending bonus points & records 54-FZ offset receipt
 */
export async function redeemPatientAbonementUnit(
	orgId: string,
	abonementId: string,
	input: RedeemAbonementBody,
	externalTx?: TenantDb,
	asOfDate: Date = new Date(),
): Promise<RedeemPatientAbonementResult> {
	const run = async (tx: TenantDb): Promise<RedeemPatientAbonementResult> => {
		if (!Number.isInteger(input.unitsToDeduct) || input.unitsToDeduct <= 0) {
			throw new AbonementDomainError(
				400,
				"InvalidAbonementUnits",
				"Количество списываемых единиц абонемента должно быть положительным целым числом",
			);
		}
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':abonement_redeem:' || ${abonementId}))`,
		);

		const abonement = await lockAbonementForUpdateInTx(tx, orgId, abonementId);
		if (abonement.status !== "active") {
			throw new AbonementDomainError(
				409,
				"AbonementNotActive",
				`Абонемент в статусе ${abonement.status} не может быть списан`,
			);
		}
		if (abonement.expiresAt) {
			const clinicTz = resolveValidIanaTimeZone(await clinicTimeZone(orgId, tx));
			if (isExpiredInClinicTimeZone(abonement.expiresAt, clinicTz, asOfDate)) {
				await tx
					.update(patientAbonements)
					.set({ status: "expired", updatedAt: asOfDate })
					.where(
						and(
							eq(patientAbonements.id, abonement.id),
							eq(patientAbonements.organizationId, orgId),
						),
					);
				throw new AbonementDomainError(409, "AbonementExpired", "Срок действия абонемента истёк");
			}
		}
		if (abonement.remainingUnits < input.unitsToDeduct) {
			throw new AbonementDomainError(
				409,
				"InsufficientAbonementUnits",
				`Недостаточно единиц в абонементе: доступно ${abonement.remainingUnits}, запрошено ${input.unitsToDeduct}`,
			);
		}

		const targetPatientId = input.patientId ?? abonement.patientId;
		await assertFamilyAccessInTx(
			tx,
			orgId,
			abonement.patientId,
			targetPatientId,
			abonement.allowFamilyMembers,
		);

		const redeemingLegalInn = await lockClinicsAndVerifyInnInTx(tx, {
			orgId,
			sellingClinicId: abonement.sellingClinicId,
			sellingLegalInn: abonement.sellingLegalInn,
			redeemingClinicId: input.redeemingClinicId,
		});

		const { newRemainingUnits, allocatedBig, allocatedRevenueKopecks, nextStatus } =
			computeRedeemedRevenueAllocation({
				remainingUnitsBefore: abonement.remainingUnits,
				unitsToDeduct: input.unitsToDeduct,
				unitAllocatedKopecks: abonement.unitAllocatedKopecks,
				lastUnitAllocatedKopecks: abonement.lastUnitAllocatedKopecks,
			});

		let clearingEntryId: string | null = null;
		if (input.redeemingClinicId !== abonement.sellingClinicId && allocatedBig > 0n) {
			const clearingIdempotencyKey = input.idempotencyKey
				? `ab_redeem:${abonementId}:${input.idempotencyKey}`
				: `ab_redeem:${abonementId}:${Date.now()}:${newRemainingUnits}`;
			clearingEntryId = await insertInterBranchClearingInTx(tx, {
				orgId,
				fromClinicId: abonement.sellingClinicId,
				toClinicId: input.redeemingClinicId,
				sourceLegalInn: abonement.sellingLegalInn,
				targetLegalInn: redeemingLegalInn,
				patientId: targetPatientId,
				amountKopecks: allocatedBig,
				idempotencyKey: clearingIdempotencyKey,
				notes: `Межфилиальный зачёт аванса по абонементу «${abonement.title}»${input.visitId ? ` (визит ${input.visitId})` : ""}`,
			});
		}

		const [usage] = await tx
			.insert(patientAbonementUsages)
			.values({
				organizationId: orgId,
				abonementId: abonement.id,
				patientId: targetPatientId,
				redeemingClinicId: input.redeemingClinicId,
				sellingLegalInn: abonement.sellingLegalInn,
				redeemingLegalInn,
				visitId: input.visitId ?? null,
				appointmentId: input.appointmentId ?? null,
				doctorUserId: input.doctorUserId,
				unitsDeducted: input.unitsToDeduct,
				allocatedRevenueKopecks: allocatedBig,
				listPriceSnapshotKopecks: abonement.listPricePerUnitKopecks * BigInt(input.unitsToDeduct),
				clearingEntryId,
			})
			.returning();

		const [updatedAbonement] = await tx
			.update(patientAbonements)
			.set({
				remainingUnits: sql`${patientAbonements.remainingUnits} - ${input.unitsToDeduct}`,
				status: nextStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patientAbonements.id, abonement.id),
					eq(patientAbonements.organizationId, orgId),
					gte(patientAbonements.remainingUnits, input.unitsToDeduct),
				),
			)
			.returning({ id: patientAbonements.id });
		if (!updatedAbonement) {
			throw new AbonementDomainError(
				409,
				"InsufficientAbonementUnits",
				"Недостаточно единиц в абонементе при атомарном списании",
			);
		}

		if (usage) {
			await unlockProportionalBonusOnRedeemInTx(tx, {
				orgId,
				patientId: abonement.patientId,
				usageId: usage.id,
				abonementTitle: abonement.title,
				earnedBonusPoints: abonement.earnedBonusPoints,
				totalUnits: abonement.totalUnits,
				unitsToDeduct: input.unitsToDeduct,
				newRemainingUnits,
			});

			if (allocatedRevenueKopecks > 0) {
				await tx.insert(fiscalReceiptQueue).values({
					organizationId: orgId,
					paymentId: abonement.purchasePaymentId,
					visitId: input.visitId ?? null,
					clientMutationId: `ab_offset_receipt:${usage.id}`,
					receiptType: "income",
					status: "pending_print",
					payloadJson: buildRedeemOffsetFiscalPayload({
						allocatedRevenueKopecks,
						title: abonement.title,
						redeemingLegalInn,
					}),
				});
			}
		}

		return {
			usage,
			abonementId: abonement.id,
			remainingUnits: newRemainingUnits,
			status: nextStatus,
			allocatedRevenueKopecks,
			clearingEntryId,
		};
	};

	return externalTx ? run(externalTx) : withTenantWriteCtx(orgId, run);
}

export async function listPatientAbonements(
	tx: TenantDb,
	orgId: string,
	filters?: ListPatientAbonementsFilters,
): Promise<AbonementRow[]> {
	return listPatientAbonementsInTx(tx, orgId, filters);
}
