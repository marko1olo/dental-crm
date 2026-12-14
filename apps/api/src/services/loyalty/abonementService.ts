import {
	calculateZoZppAbonementRefund,
	computeAbonementUnitAllocations,
	type CreatePatientAbonementBody,
	formatDateKeyInTimeZone,
	kopecksToNumericString,
	type RedeemAbonementBody,
	type RefundAbonementBody,
} from "@dental/shared";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	bonusTransactions,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinics,
	fiscalReceiptQueue,
	interBranchClearingEntries,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patientBonusBalances,
	patientRelationships,
	patients,
	payments,
	payrollClawbackAdjustments,
	visits,
} from "../../db/schema.js";
import { toBigIntKopecks, toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { createApiLogger } from "../../observability/logger.js";
import { assertAccountingPeriodOpen } from "../finance/accountingPeriodsService.js";
import { resolveClinicLegalInnInTx } from "../network/networkHelpers.js";

const abonementLogger = createApiLogger("abonementService");

export class AbonementDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details?: Record<string, unknown> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Record<string, unknown> | undefined,
	) {
		super(message);
		this.name = "AbonementDomainError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}

async function resolveTargetCashBoxForMethodInTx(
	tx: TenantDb,
	orgId: string,
	method: string,
	explicitCashBoxId?: string | undefined,
): Promise<typeof cashBoxes.$inferSelect | null> {
	const isNonCash =
		method === "card" ||
		method === "sbp" ||
		method === "online" ||
		method === "bank_transfer";

	if (explicitCashBoxId) {
		const [box] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.id, explicitCashBoxId), eq(cashBoxes.organizationId, orgId)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		if (!box) return null;
		if (
			isNonCash &&
			(box.type === "main" ||
				(!box.isCashless &&
					box.type !== "cashless" &&
					box.type !== "sbp" &&
					box.type !== "account"))
		) {
			throw new AbonementDomainError(
				400,
				"InvalidCashboxForRefundMethod",
				"Безналичная операция не может проводиться через наличную кассу main",
				{ cashBoxId: box.id, cashBoxType: box.type, method },
			);
		}
		return box;
	}

	const preferredTypes =
		method === "bank_transfer"
			? ["account", "cashless"]
			: isNonCash
				? ["cashless", "account"]
				: ["main"];

	for (const boxType of preferredTypes) {
		const [box] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, boxType)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		if (box) return box;
	}

	if (isNonCash) {
		const [cashlessFallback] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.isCashless, true)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		return cashlessFallback ?? null;
	}

	return null;
}

/**
 * Sells a prepaid abonement package with 0 RUB doctor salary accrued on purchase,
 * exact integer allocation invariant, 54-FZ prepayment receipt, and pending bonus locking.
 */
export async function createPatientAbonement(
	orgId: string,
	input: CreatePatientAbonementBody,
	externalTx?: TenantDb,
) {
	const run = async (tx: TenantDb) => {
		const [orgRow] = await tx
			.select({ inn: organizations.inn })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const [clinicRow] = await tx
			.select({ id: clinics.id, legalInn: clinics.legalInn, name: clinics.name })
			.from(clinics)
			.where(
				and(
					eq(clinics.id, input.sellingClinicId),
					eq(clinics.organizationId, orgId),
				),
			)
			.orderBy(asc(clinics.id))
			.for("update")
			.limit(1);
		if (!clinicRow) {
			throw new AbonementDomainError(404, "ClinicNotFound", "Филиал продажи не найден");
		}

		const sellingLegalInn = await resolveClinicLegalInnInTx(
			tx,
			orgId,
			clinicRow.id,
			clinicRow.legalInn,
			orgRow?.inn,
		);
		if (!sellingLegalInn) {
			throw new AbonementDomainError(
				400,
				"LegalInnRequired",
				"Для продажи абонемента требуется ИНН юридического лица филиала",
			);
		}

		const [patientRow] = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.id, input.patientId), eq(patients.organizationId, orgId)))
			.limit(1);
		if (!patientRow) {
			throw new AbonementDomainError(404, "PatientNotFound", "Пациент не найден");
		}

		const { unitAllocatedKopecks, lastUnitAllocatedKopecks } =
			computeAbonementUnitAllocations(input.purchasePriceKopecks, input.totalUnits);

		const targetBox = await resolveTargetCashBoxForMethodInTx(
			tx,
			orgId,
			input.paymentMethod,
			input.cashBoxId,
		);

		let updatedBoxId: string | null = targetBox?.id ?? null;
		if (targetBox) {
			const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
			const purchaseKopBig = BigInt(input.purchasePriceKopecks);
			const afterKop = beforeKop + purchaseKopBig;
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: afterKop, updatedAt: new Date() })
				.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

			const [activeShift] = await tx
				.select({ id: cashBoxShifts.id })
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, orgId),
						eq(cashBoxShifts.cashBoxId, targetBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.limit(1);

			await tx.insert(cashOperations).values({
				organizationId: orgId,
				clinicId: clinicRow.id,
				cashBoxId: targetBox.id,
				shiftId: activeShift?.id ?? null,
				operationType: "income",
				amountKopecks: purchaseKopBig,
				balanceBeforeKopecks: beforeKop,
				balanceAfterKopecks: afterKop,
				patientId: input.patientId,
				reasonText: `Продажа абонемента: ${input.title}`,
			});
		}

		const clientMutationId = input.clientMutationId ?? `ab_buy:${orgId}:${input.patientId}:${Date.now()}`;
		const dbPaymentMethod: "cash" | "card" | "bank_transfer" | "online" =
			input.paymentMethod === "sbp" ? "online" : input.paymentMethod;
		const [purchasePayment] = await tx
			.insert(payments)
			.values({
				organizationId: orgId,
				clinicId: clinicRow.id,
				patientId: input.patientId,
				visitId: null, // Explicitly 0 RUB doctor salary accrued on abonement purchase
				amountKopecks: BigInt(input.purchasePriceKopecks),
				method: dbPaymentMethod,
				status: "paid",
				clientMutationId,
				note: `Аванс по абонементу: ${input.title}`,
			})
			.returning({ id: payments.id });

		if (purchasePayment) {
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: orgId,
				paymentId: purchasePayment.id,
				clientMutationId: `ab_buy_receipt:${purchasePayment.id}`,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					tag1214Method: "advance",
					tag1199Vat: "vat_none",
					amountKopecks: input.purchasePriceKopecks,
					itemTitle: `Аванс по абонементу: ${input.title}`,
					sellingLegalInn,
				},
			});
		}

		const [abonement] = await tx
			.insert(patientAbonements)
			.values({
				organizationId: orgId,
				sellingClinicId: clinicRow.id,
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
				purchasePaymentId: purchasePayment?.id ?? null,
				earnedBonusPoints: toBigIntKopecks(input.earnedBonusPoints),
				allowFamilyMembers: input.allowFamilyMembers,
				status: "active",
				expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
			})
			.returning();

		// Lock earned bonus points as pendingPoints until abonement units are actually consumed
		if (input.earnedBonusPoints > 0 && abonement) {
			await tx
				.insert(patientBonusBalances)
				.values({
					organizationId: orgId,
					patientId: input.patientId,
					activePoints: "0.00",
					pendingPoints: String(input.earnedBonusPoints),
					lifetimeEarnedPoints: String(input.earnedBonusPoints),
				})
				.onConflictDoUpdate({
					target: [patientBonusBalances.organizationId, patientBonusBalances.patientId],
					set: {
						pendingPoints: sql`${patientBonusBalances.pendingPoints} + ${String(input.earnedBonusPoints)}::numeric`,
						lifetimeEarnedPoints: sql`${patientBonusBalances.lifetimeEarnedPoints} + ${String(input.earnedBonusPoints)}::numeric`,
						updatedAt: new Date(),
					},
				});

			const [bal] = await tx
				.select({ activePoints: patientBonusBalances.activePoints })
				.from(patientBonusBalances)
				.where(
					and(
						eq(patientBonusBalances.organizationId, orgId),
						eq(patientBonusBalances.patientId, input.patientId),
					),
				)
				.limit(1);

			await tx.insert(bonusTransactions).values({
				organizationId: orgId,
				patientId: input.patientId,
				relatedPaymentId: purchasePayment?.id ?? null,
				clientMutationId: `ab_bonus_pending:${abonement.id}`,
				type: "abonement_pending",
				amountPoints: String(input.earnedBonusPoints),
				balanceAfterPoints: bal?.activePoints ?? "0.00",
				unspentPoints: String(input.earnedBonusPoints),
				description: `Отложенные баллы за абонемент «${input.title}» (разблокируются при прохождении визитов)`,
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
) {
	const run = async (tx: TenantDb) => {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtext(${orgId} || ':abonement_redeem:' || ${abonementId}))`,
		);

		const [abonement] = await tx
			.select()
			.from(patientAbonements)
			.where(and(eq(patientAbonements.id, abonementId), eq(patientAbonements.organizationId, orgId)))
			.orderBy(asc(patientAbonements.id))
			.for("update")
			.limit(1);

		if (!abonement) {
			throw new AbonementDomainError(404, "AbonementNotFound", "Абонемент не найден");
		}
		if (abonement.status !== "active") {
			throw new AbonementDomainError(
				409,
				"AbonementNotActive",
				`Абонемент в статусе ${abonement.status} не может быть списан`,
			);
		}
		if (abonement.expiresAt && abonement.expiresAt.getTime() < Date.now()) {
			await tx
				.update(patientAbonements)
				.set({ status: "expired", updatedAt: new Date() })
				.where(eq(patientAbonements.id, abonement.id));
			throw new AbonementDomainError(409, "AbonementExpired", "Срок действия абонемента истёк");
		}
		if (abonement.remainingUnits < input.unitsToDeduct) {
			throw new AbonementDomainError(
				409,
				"InsufficientAbonementUnits",
				`Недостаточно единиц в абонементе: доступно ${abonement.remainingUnits}, запрошено ${input.unitsToDeduct}`,
			);
		}

		const targetPatientId = input.patientId ?? abonement.patientId;
		if (targetPatientId !== abonement.patientId) {
			if (!abonement.allowFamilyMembers) {
				throw new AbonementDomainError(
					403,
					"FamilyRedemptionForbidden",
					"Семейное списание для этого абонемента запрещено",
				);
			}
			const [rel] = await tx
				.select({ id: patientRelationships.id })
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, orgId),
						or(
							and(
								eq(patientRelationships.patientId, abonement.patientId),
								eq(patientRelationships.relatedPatientId, targetPatientId),
							),
							and(
								eq(patientRelationships.patientId, targetPatientId),
								eq(patientRelationships.relatedPatientId, abonement.patientId),
							),
						),
					),
				)
				.limit(1);
			if (!rel) {
				throw new AbonementDomainError(
					403,
					"PatientNotInFamilyGroup",
					"Пациент не подтверждён как член семьи владельца абонемента",
				);
			}
		}

		// Lock both selling and redeeming clinics in consistent ORDER BY id ASC to avoid 40P01 deadlocks
		const clinicIds = Array.from(
			new Set([abonement.sellingClinicId, input.redeemingClinicId]),
		).sort();
		const clinicRows = await tx
			.select({ id: clinics.id, legalInn: clinics.legalInn, name: clinics.name })
			.from(clinics)
			.where(and(eq(clinics.organizationId, orgId), inArray(clinics.id, clinicIds)))
			.orderBy(asc(clinics.id))
			.for("update");

		const redeemingClinic = clinicRows.find((c) => c.id === input.redeemingClinicId);
		if (!redeemingClinic) {
			throw new AbonementDomainError(404, "RedeemingClinicNotFound", "Филиал списания не найден");
		}

		const [orgRow] = await tx
			.select({ inn: organizations.inn })
			.from(organizations)
			.where(eq(organizations.id, orgId))
			.limit(1);

		const redeemingLegalInn =
			(await resolveClinicLegalInnInTx(
				tx,
				orgId,
				redeemingClinic.id,
				redeemingClinic.legalInn,
				orgRow?.inn,
			)) ?? "";

		if (!redeemingLegalInn || redeemingLegalInn !== abonement.sellingLegalInn) {
			throw new AbonementDomainError(
				409,
				"CrossInnFiscalShield",
				"Списание авансового абонемента между разными юридическими лицами (ИНН) недоступно",
				{
					sellingLegalInn: abonement.sellingLegalInn,
					redeemingLegalInn: redeemingLegalInn || null,
					sellingClinicId: abonement.sellingClinicId,
					redeemingClinicId: input.redeemingClinicId,
				},
			);
		}

		const newRemainingUnits = abonement.remainingUnits - input.unitsToDeduct;
		let allocatedBig = 0n;
		if (newRemainingUnits === 0 && input.unitsToDeduct > 0) {
			allocatedBig =
				BigInt(input.unitsToDeduct - 1) * abonement.unitAllocatedKopecks +
				abonement.lastUnitAllocatedKopecks;
		} else {
			allocatedBig = BigInt(input.unitsToDeduct) * abonement.unitAllocatedKopecks;
		}
		const allocatedRevenueKopecks = toSafeKopecksNumber(allocatedBig);

		// Inter-branch advance_transfer clearing when redeemed in another branch with same INN
		let clearingEntryId: string | null = null;
		if (input.redeemingClinicId !== abonement.sellingClinicId && allocatedBig > 0n) {
			const clearingIdempotencyKey =
				input.idempotencyKey
					? `ab_redeem:${abonementId}:${input.idempotencyKey}`
					: `ab_redeem:${abonementId}:${Date.now()}:${newRemainingUnits}`;
			const [clearing] = await tx
				.insert(interBranchClearingEntries)
				.values({
					organizationId: orgId,
					fromClinicId: abonement.sellingClinicId,
					toClinicId: input.redeemingClinicId,
					sourceLegalInn: abonement.sellingLegalInn,
					targetLegalInn: redeemingLegalInn,
					kind: "advance_transfer",
					patientId: targetPatientId,
					amountKopecks: allocatedBig,
					idempotencyKey: clearingIdempotencyKey,
					status: "posted",
					notes: `Межфилиальный зачёт аванса по абонементу «${abonement.title}»${input.visitId ? ` (визит ${input.visitId})` : ""}`,
				})
				.returning({ id: interBranchClearingEntries.id });
			clearingEntryId = clearing?.id ?? null;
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

		const nextStatus = newRemainingUnits === 0 ? "exhausted" : "active";
		await tx
			.update(patientAbonements)
			.set({
				remainingUnits: newRemainingUnits,
				status: nextStatus,
				updatedAt: new Date(),
			})
			.where(eq(patientAbonements.id, abonement.id));

		// Unlock proportional pending bonus points on real visit redemption
		if (abonement.earnedBonusPoints > 0n && abonement.totalUnits > 0) {
			const unlockBig =
				newRemainingUnits === 0
					? undefined
					: (abonement.earnedBonusPoints * BigInt(input.unitsToDeduct)) /
						BigInt(abonement.totalUnits);
			const [balRow] = await tx
				.select({
					activePoints: patientBonusBalances.activePoints,
					pendingPoints: patientBonusBalances.pendingPoints,
				})
				.from(patientBonusBalances)
				.where(
					and(
						eq(patientBonusBalances.organizationId, orgId),
						eq(patientBonusBalances.patientId, abonement.patientId),
					),
				)
				.orderBy(asc(patientBonusBalances.id))
				.for("update")
				.limit(1);

			if (balRow) {
				const pendingVal = Number(balRow.pendingPoints ?? 0);
				const unlockAmount = Math.min(
					pendingVal,
					unlockBig === undefined ? pendingVal : Number(unlockBig),
				);
				if (unlockAmount > 0 && usage) {
					await tx
						.update(patientBonusBalances)
						.set({
							pendingPoints: sql`GREATEST(0, ${patientBonusBalances.pendingPoints} - ${String(unlockAmount)}::numeric)`,
							activePoints: sql`${patientBonusBalances.activePoints} + ${String(unlockAmount)}::numeric`,
							updatedAt: new Date(),
						})
						.where(
							and(
								eq(patientBonusBalances.organizationId, orgId),
								eq(patientBonusBalances.patientId, abonement.patientId),
							),
						);

					await tx.insert(bonusTransactions).values({
						organizationId: orgId,
						patientId: abonement.patientId,
						clientMutationId: `ab_bonus_unlock:${usage.id}`,
						type: "abonement_unlock",
						amountPoints: String(unlockAmount),
						balanceAfterPoints: String(Number(balRow.activePoints ?? 0) + unlockAmount),
						unspentPoints: String(unlockAmount),
						description: `Разблокировка баллов после списания визита по абонементу «${abonement.title}»`,
					});
				}
			}
		}

		// Queue 54-FZ tag 1215 advance-offset fiscal receipt
		if (usage && allocatedRevenueKopecks > 0) {
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: orgId,
				paymentId: abonement.purchasePaymentId,
				visitId: input.visitId ?? null,
				clientMutationId: `ab_offset_receipt:${usage.id}`,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					tag1214Method: "full_payment",
					tag1215AdvanceOffsetKopecks: allocatedRevenueKopecks,
					tag1199Vat: "vat_none",
					itemTitle: `Зачёт аванса по абонементу: ${abonement.title}`,
					redeemingLegalInn,
				},
			});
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

/**
 * ст. 32 ЗоЗПП refund with anti-bonus-fraud clawback and cashless cashbox routing.
 */
export async function refundPatientAbonementZoZpp(
	orgId: string,
	abonementId: string,
	input: RefundAbonementBody,
	externalTx?: TenantDb,
) {
	const run = async (tx: TenantDb) => {
		await assertAccountingPeriodOpen(tx, orgId, new Date());

		const [abonement] = await tx
			.select()
			.from(patientAbonements)
			.where(and(eq(patientAbonements.id, abonementId), eq(patientAbonements.organizationId, orgId)))
			.orderBy(asc(patientAbonements.id))
			.for("update")
			.limit(1);

		if (!abonement) {
			throw new AbonementDomainError(404, "AbonementNotFound", "Абонемент не найден");
		}
		if (abonement.status === "refunded") {
			throw new AbonementDomainError(
				409,
				"AbonementAlreadyRefunded",
				"Возврат по этому абонементу уже выполнен",
			);
		}

		const [balRow] = await tx
			.select({
				activePoints: patientBonusBalances.activePoints,
				pendingPoints: patientBonusBalances.pendingPoints,
			})
			.from(patientBonusBalances)
			.where(
				and(
					eq(patientBonusBalances.organizationId, orgId),
					eq(patientBonusBalances.patientId, abonement.patientId),
				),
			)
			.orderBy(asc(patientBonusBalances.id))
			.for("update")
			.limit(1);

		const pendingPts = Math.max(0, Math.floor(Number(balRow?.pendingPoints ?? 0)));
		const activePts = Math.max(0, Math.floor(Number(balRow?.activePoints ?? 0)));
		const earnedBonusPts = toSafeKopecksNumber(abonement.earnedBonusPoints);
		const unlockedOrRemainingEarned = Math.min(earnedBonusPts, pendingPts + activePts);
		const spentEarnedBonusPoints = Math.max(
			0,
			earnedBonusPts - unlockedOrRemainingEarned,
		);

		const zozpp = calculateZoZppAbonementRefund({
			purchasePriceKopecks: toSafeKopecksNumber(abonement.purchasePriceKopecks),
			unitAllocatedKopecks: toSafeKopecksNumber(abonement.unitAllocatedKopecks),
			lastUnitAllocatedKopecks: toSafeKopecksNumber(abonement.lastUnitAllocatedKopecks),
			listPricePerUnitKopecks: toSafeKopecksNumber(abonement.listPricePerUnitKopecks),
			totalUnits: abonement.totalUnits,
			remainingUnits: abonement.remainingUnits,
			calculationMode: input.calculationMode,
			earnedBonusPoints: earnedBonusPts,
			spentEarnedBonusPoints,
			bonusClawbackPolicy: input.bonusClawbackPolicy,
		});

		const refundMethod = input.method ?? abonement.paymentMethod;
		const targetBox = await resolveTargetCashBoxForMethodInTx(
			tx,
			orgId,
			refundMethod,
			input.cashBoxId,
		);
		if (!targetBox) {
			throw new AbonementDomainError(
				404,
				"RefundCashboxNotFound",
				`Не найдена касса для возврата методом ${refundMethod}`,
			);
		}

		const beforeKop = BigInt(targetBox.balanceKopecks ?? 0n);
		const zozppRefundBig = BigInt(zozpp.netCashRefundKopecks);
		if (!targetBox.isCashless && beforeKop < zozppRefundBig) {
			throw new AbonementDomainError(
				409,
				"InsufficientCashboxFunds",
				"Недостаточно средств в кассе для возврата",
			);
		}
		const afterKop = beforeKop - zozppRefundBig;

		await tx
			.update(cashBoxes)
			.set({ balanceKopecks: afterKop, updatedAt: new Date() })
			.where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, orgId)));

		await tx.insert(cashOperations).values({
			organizationId: orgId,
			clinicId: abonement.sellingClinicId,
			cashBoxId: targetBox.id,
			operationType: "expense",
			amountKopecks: zozppRefundBig,
			balanceBeforeKopecks: beforeKop,
			balanceAfterKopecks: afterKop,
			operatorId: input.operatorId ?? null,
			patientId: abonement.patientId,
			reasonText: input.reasonText ?? `Возврат абонемента по ст. 32 ЗоЗПП: ${abonement.title}`,
		});

		const dbRefundMethod: "cash" | "card" | "bank_transfer" | "online" =
			refundMethod === "sbp" || refundMethod === "online"
				? "online"
				: refundMethod === "cash"
					? "cash"
					: refundMethod === "bank_transfer"
						? "bank_transfer"
						: "card";
		const [refundPayment] = await tx
			.insert(payments)
			.values({
				organizationId: orgId,
				clinicId: abonement.sellingClinicId,
				patientId: abonement.patientId,
				parentPaymentId: abonement.purchasePaymentId,
				amountKopecks: -zozppRefundBig,
				method: dbRefundMethod,
				status: "refunded",
				clientMutationId: `ab_refund:${abonement.id}`,
				note: input.reasonText ?? `Возврат абонемента по ст. 32 ЗоЗПП: ${abonement.title}`,
			})
			.returning({ id: payments.id });

		if (refundPayment) {
			await tx.insert(fiscalReceiptQueue).values({
				organizationId: orgId,
				paymentId: refundPayment.id,
				clientMutationId: `ab_refund_receipt:${refundPayment.id}`,
				receiptType: "income_return",
				status: "pending_print",
				payloadJson: {
					tag1214Method: "full_payment",
					tag1199Vat: "vat_none",
					amountKopecks: zozpp.netCashRefundKopecks,
					itemTitle: `Возврат за неиспользованный остаток абонемента: ${abonement.title}`,
					sellingLegalInn: abonement.sellingLegalInn,
				},
			});
		}

		// Clawback unearned bonus points (pending first, then active/debt)
		if (zozpp.bonusPointsToClawback > 0 && balRow) {
			const takePending = Math.min(pendingPts, zozpp.bonusPointsToClawback);
			const remainingClawback = zozpp.bonusPointsToClawback - takePending;
			const takeActive = Math.min(activePts, remainingClawback);
			const debtPts = Math.max(0, remainingClawback - takeActive);
			const nextActive =
				input.bonusClawbackPolicy === "bonus_debt_only"
					? activePts - takeActive - debtPts
					: activePts - takeActive;

			await tx
				.update(patientBonusBalances)
				.set({
					pendingPoints: String(pendingPts - takePending),
					activePoints: String(nextActive),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientBonusBalances.organizationId, orgId),
						eq(patientBonusBalances.patientId, abonement.patientId),
					),
				);

			await tx.insert(bonusTransactions).values({
				organizationId: orgId,
				patientId: abonement.patientId,
				relatedPaymentId: refundPayment?.id ?? null,
				clientMutationId: `ab_bonus_clawback:${abonement.id}`,
				type: "refund_clawback",
				amountPoints: String(-zozpp.bonusPointsToClawback),
				balanceAfterPoints: String(nextActive),
				unspentPoints: "0.00",
				description: `Аннулирование начисленных баллов при возврате абонемента по ст. 32 ЗоЗПП (${kopecksToNumericString(zozpp.netCashRefundKopecks)} ₽)`,
			});
		}

		await tx
			.update(patientAbonements)
			.set({
				status: "refunded",
				remainingUnits: 0,
				refundedKopecks: zozppRefundBig,
				refundPaymentId: refundPayment?.id ?? null,
				updatedAt: new Date(),
			})
			.where(eq(patientAbonements.id, abonement.id));

		return {
			abonementId: abonement.id,
			status: "refunded" as const,
			cashBoxId: targetBox.id,
			cashBoxType: targetBox.type,
			refundPaymentId: refundPayment?.id ?? null,
			...zozpp,
		};
	};

	return externalTx ? run(externalTx) : withTenantWriteCtx(orgId, run);
}

/**
 * Reverses active abonement usages if a linked appointment/visit is cancelled or marked no_show.
 * Restores units, creates clearing reversal if applicable, and logs payroll clawback if period closed.
 */
export async function reverseAbonementUsageOnVisitCancel(
	tx: TenantDb,
	orgId: string,
	params: {
		appointmentId?: string | null | undefined;
		visitId?: string | null | undefined;
		reason?: string | undefined;
	},
): Promise<number> {
	const conditions = [
		eq(patientAbonementUsages.organizationId, orgId),
		eq(patientAbonementUsages.isReversed, false),
	];
	if (params.visitId && params.appointmentId) {
		const visitOrAppointment = or(
			eq(patientAbonementUsages.visitId, params.visitId),
			eq(patientAbonementUsages.appointmentId, params.appointmentId),
		);
		if (visitOrAppointment) {
			conditions.push(visitOrAppointment);
		}
	} else if (params.visitId) {
		conditions.push(eq(patientAbonementUsages.visitId, params.visitId));
	} else if (params.appointmentId) {
		conditions.push(eq(patientAbonementUsages.appointmentId, params.appointmentId));
	} else {
		return 0;
	}

	const activeUsages = await tx
		.select()
		.from(patientAbonementUsages)
		.where(and(...conditions))
		.orderBy(asc(patientAbonementUsages.id))
		.for("update");

	if (activeUsages.length === 0) return 0;

	let reversedCount = 0;
	for (const usage of activeUsages) {
		const [abonement] = await tx
			.select()
			.from(patientAbonements)
			.where(
				and(
					eq(patientAbonements.id, usage.abonementId),
					eq(patientAbonements.organizationId, orgId),
				),
			)
			.orderBy(asc(patientAbonements.id))
			.for("update")
			.limit(1);

		await tx
			.update(patientAbonementUsages)
			.set({
				isReversed: true,
				reversedAt: new Date(),
				reversedReason: params.reason ?? "visit_cancelled_or_no_show",
			})
			.where(eq(patientAbonementUsages.id, usage.id));

		if (abonement && abonement.status !== "refunded") {
			const restoredUnits = Math.min(
				abonement.totalUnits,
				abonement.remainingUnits + usage.unitsDeducted,
			);
			await tx
				.update(patientAbonements)
				.set({
					remainingUnits: restoredUnits,
					status: restoredUnits > 0 ? "active" : abonement.status,
					updatedAt: new Date(),
				})
				.where(eq(patientAbonements.id, abonement.id));
		}

		if (usage.clearingEntryId) {
			await tx
				.update(interBranchClearingEntries)
				.set({ status: "reversed" })
				.where(
					and(
						eq(interBranchClearingEntries.id, usage.clearingEntryId),
						eq(interBranchClearingEntries.organizationId, orgId),
					),
				);
		}

		// If the usage fell into a closed accounting period, create payrollClawbackAdjustments
		if (abonement?.purchasePaymentId && usage.doctorUserId) {
			const tz = "Europe/Moscow";
			const redeemedMonth = formatDateKeyInTimeZone(usage.redeemedAt, tz).slice(0, 7);
			const currentMonth = formatDateKeyInTimeZone(new Date(), tz).slice(0, 7);
			if (redeemedMonth !== currentMonth) {
				await tx.insert(payrollClawbackAdjustments).values({
					organizationId: orgId,
					doctorId: usage.doctorUserId,
					originalPaymentId: abonement.purchasePaymentId,
					sourcePeriodMonth: redeemedMonth,
					targetPeriodMonth: currentMonth,
					refundAmountKopecks: BigInt(usage.allocatedRevenueKopecks),
					clawbackAmountKopecks: BigInt(usage.allocatedRevenueKopecks),
					status: "pending",
					reason: `Сторно списания абонемента (${params.reason ?? "отмена визита"})`,
				});
			}
		}

		// Mark linked visit cancelled check handled cleanly
		if (usage.visitId) {
			abonementLogger.info(
				{ orgId, usageId: usage.id, visitId: usage.visitId },
				"[reverseAbonementUsageOnVisitCancel] Restored abonement unit on visit cancellation",
			);
		}

		reversedCount += 1;
	}

	return reversedCount;
}

function parseAbonementStatusFilter(
	raw: string | undefined,
): "active" | "exhausted" | "expired" | "refunded" | null {
	if (raw === "active" || raw === "exhausted" || raw === "expired" || raw === "refunded") {
		return raw;
	}
	return null;
}

export async function listPatientAbonements(
	tx: TenantDb,
	orgId: string,
	filters?: { patientId?: string | undefined; status?: string | undefined; limit?: number | undefined },
) {
	const conditions = [eq(patientAbonements.organizationId, orgId)];
	if (filters?.patientId) conditions.push(eq(patientAbonements.patientId, filters.patientId));
	const safeStatus = parseAbonementStatusFilter(filters?.status);
	if (safeStatus) {
		conditions.push(eq(patientAbonements.status, safeStatus));
	}
	return tx
		.select()
		.from(patientAbonements)
		.where(and(...conditions))
		.orderBy(desc(patientAbonements.createdAt))
		.limit(filters?.limit ?? 50);
}
