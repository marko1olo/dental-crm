import { kopecksToNumericString, parseKopecks, sumKopecks } from "@dental/shared";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import { bonusTransactions, patientBonusBalances, patientRelationships, patients, payments } from "../../db/schema.js";
import { reconcileInvoiceBalanceInDb } from "../billingRoutes/invoiceBalanceReconciler.js";
import { deductUnspentPointsFifo, processPatientExpiredBonuses } from "./bonusBalanceService.js";
import {
	isPgUniqueViolation,
	lockAndResolveLoyaltyInvoice,
	evaluateLoyaltyRedemptionCoverage,
} from "./bonusRedemptionUtils.js";

export interface ExecuteFamilyBonusRedeemParams {
	readonly orgId: string;
	readonly familyGroupId?: string | undefined;
	readonly sponsorPatientId: string;
	readonly targetPatientId: string;
	readonly invoiceId?: string | null | undefined;
	readonly invoiceAmountRub?: number | undefined;
	readonly pointsToRedeem: number;
	readonly allowFullCoverage?: boolean | undefined;
	readonly clientMutationId?: string | undefined;
	readonly description: string;
	readonly createdById?: string | null | undefined;
	readonly txClient?: TenantDb | undefined;
}

const MAX_FAMILY_GROUP_MEMBERS = 100;

async function resolveFamilyPoolMemberIdsForReplay(
	tx: TenantDb,
	orgId: string,
	targetPatientId: string,
	sponsorPatientId: string,
): Promise<string[]> {
	const memberRows = await tx
		.select({ id: patients.id, familyGroupId: patients.familyGroupId })
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, orgId),
				inArray(patients.id, [targetPatientId, sponsorPatientId]),
			),
		)
		.limit(2);
	const groupId =
		memberRows.find((r) => r.id === targetPatientId)?.familyGroupId ??
		memberRows.find((r) => r.id === sponsorPatientId)?.familyGroupId;
	let poolIds = Array.from(new Set([targetPatientId, sponsorPatientId]));
	if (groupId) {
		const groupMembers = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(and(eq(patients.organizationId, orgId), eq(patients.familyGroupId, groupId)))
			.limit(MAX_FAMILY_GROUP_MEMBERS);
		poolIds = Array.from(new Set([...groupMembers.map((m) => m.id), ...poolIds]));
	}
	return poolIds;
}

async function computeFamilyPoolBalancePoints(
	tx: TenantDb,
	orgId: string,
	patientIds: readonly string[],
): Promise<number> {
	if (patientIds.length === 0) return 0;
	const balances = await tx
		.select({ activePoints: patientBonusBalances.activePoints })
		.from(patientBonusBalances)
		.where(
			and(
				eq(patientBonusBalances.organizationId, orgId),
				inArray(patientBonusBalances.patientId, [...patientIds]),
			),
		);
	let totalKop = 0;
	for (const b of balances) {
		totalKop += parseKopecks(b.activePoints ?? 0);
	}
	return Number(kopecksToNumericString(totalKop));
}

export async function executeFamilyBonusRedeem(p: ExecuteFamilyBonusRedeemParams) {
	if (!Number.isFinite(p.pointsToRedeem) || p.pointsToRedeem <= 0) {
		return {
			invalidInvoice: true as const,
			message: "Количество списываемых бонусов должно быть строго больше нуля",
			code: 400,
		};
	}
	const pointsToRedeemKop = parseKopecks(p.pointsToRedeem);
	if (pointsToRedeemKop <= 0) {
		return {
			invalidInvoice: true as const,
			message: "Количество списываемых бонусов должно быть строго больше нуля (минимум 0.01 б.)",
			code: 400,
		};
	}
	const runInTx = async (tx: TenantDb) => {
		if (p.clientMutationId) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${p.orgId} || ':bonus_family_redeem:' || ${p.clientMutationId}))`,
			);
			const [existingTx] = await tx
				.select()
				.from(bonusTransactions)
				.where(
					and(
						eq(bonusTransactions.organizationId, p.orgId),
						eq(bonusTransactions.clientMutationId, p.clientMutationId),
					),
				)
				.orderBy(asc(bonusTransactions.id))
				.limit(1)
				.for("update");

			if (existingTx) {
				if (existingTx.type !== "redemption_payment") {
					return {
						invalidInvoice: true as const,
						message: "Ключ идемпотентности уже использован для другой бонусной операции",
						code: 409,
					};
				}
				const redeemedPts = Math.abs(Number(existingTx.amountPoints));
				const poolIds = await resolveFamilyPoolMemberIdsForReplay(
					tx,
					p.orgId,
					p.targetPatientId,
					p.sponsorPatientId,
				);
				if (!poolIds.includes(existingTx.patientId)) {
					return {
						invalidInvoice: true as const,
						message: "Ключ идемпотентности уже использован для другой семейной группы",
						code: 409,
					};
				}
				const remainingPoolPoints = await computeFamilyPoolBalancePoints(tx, p.orgId, poolIds);
				return {
					success: true as const,
					replayed: true as const,
					redeemedPoints: redeemedPts,
					discountRub: redeemedPts,
					remainingPoolPoints,
					paymentId: existingTx.relatedPaymentId,
					transactionId: existingTx.id,
				};
			}
		}

		const targetPatients = await tx
			.select({ id: patients.id, familyGroupId: patients.familyGroupId })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, p.orgId),
					inArray(patients.id, [p.targetPatientId, p.sponsorPatientId]),
				),
			)
			.orderBy(asc(patients.id))
			.limit(2)
			.for("no key update");

		if (targetPatients.length === 0) {
			return { notFound: true as const };
		}

		const targetPatientRow = targetPatients.find((pt) => pt.id === p.targetPatientId);
		const sponsorPatientRow = targetPatients.find((pt) => pt.id === p.sponsorPatientId);
		if (!targetPatientRow || !sponsorPatientRow) {
			return { notFound: true as const };
		}

		if (p.targetPatientId !== p.sponsorPatientId) {
			const sameFamily = Boolean(
				targetPatientRow.familyGroupId &&
				sponsorPatientRow.familyGroupId &&
				targetPatientRow.familyGroupId === sponsorPatientRow.familyGroupId,
			);
			const relRows = await tx
				.select({
					canSpendFamilyWallet: patientRelationships.canSpendFamilyWallet,
				})
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, p.orgId),
						or(
							and(
								eq(patientRelationships.patientId, p.sponsorPatientId),
								eq(patientRelationships.relatedPatientId, p.targetPatientId),
							),
							and(
								eq(patientRelationships.patientId, p.targetPatientId),
								eq(patientRelationships.relatedPatientId, p.sponsorPatientId),
							),
						),
					),
				)
				.limit(2);
			const explicitlyDenied = relRows.some((r) => r.canSpendFamilyWallet === false);
			const explicitlyAllowed = relRows.some((r) => r.canSpendFamilyWallet === true);
			// isPrimaryPayer ≠ canSpendFamilyWallet: оплата счёта за пациента не даёт права списывать семейные бонусы.
			if (explicitlyDenied || (!sameFamily && !explicitlyAllowed)) {
				return {
					invalidInvoice: true as const,
					message: "Пациенты не состоят в одной семейной группе и не имеют подтвержденных прав на списание баллов",
					code: 403,
				};
			}
		}

		const familyGroupId =
			(p.familyGroupId && p.familyGroupId === targetPatientRow.familyGroupId ? p.familyGroupId : undefined) ||
			targetPatientRow.familyGroupId ||
			sponsorPatientRow.familyGroupId;

		let allMemberIds: string[] = [];
		if (familyGroupId) {
			const familyMembers = await tx
				.select({ id: patients.id })
				.from(patients)
				.where(
					and(
						eq(patients.organizationId, p.orgId),
						eq(patients.familyGroupId, familyGroupId),
					),
				)
				.limit(MAX_FAMILY_GROUP_MEMBERS);
			allMemberIds = Array.from(
				new Set([...familyMembers.map((m) => m.id), p.targetPatientId, p.sponsorPatientId]),
			);
		} else {
			allMemberIds = Array.from(new Set([p.targetPatientId, p.sponsorPatientId]));
		}

		let effectiveInvoiceAmountRub = p.invoiceAmountRub;
		if (p.invoiceId) {
			const invRes = await lockAndResolveLoyaltyInvoice(tx, {
				orgId: p.orgId,
				invoiceId: p.invoiceId,
				allowedPatientIds: allMemberIds,
			});
			if (!invRes.ok) {
				return { invalidInvoice: true as const, message: invRes.message, code: invRes.code };
			}
			effectiveInvoiceAmountRub = invRes.invoiceTotalRub;
			const remainingInvoiceKop = parseKopecks(invRes.invoiceTotalRub);
			if (pointsToRedeemKop > remainingInvoiceKop) {
				return {
					invalidInvoice: true as const,
					message: `Сумма списания баллов (${p.pointsToRedeem}) превышает остаток по счёту (${invRes.invoiceTotalRub} ₽)`,
					code: 400,
				};
			}
		}

		// Детерминированный порядок блокировки: сначала patients (FOR NO KEY UPDATE),
		// затем patientBonusBalances (FOR UPDATE), и только потом JIT-сгорание TTL.
		const sortedMemberIds = [...allMemberIds].sort();

		await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, p.orgId),
					inArray(patients.id, sortedMemberIds),
				),
			)
			.orderBy(asc(patients.id))
			.limit(sortedMemberIds.length)
			.for("no key update");

		await tx
			.select({ id: patientBonusBalances.id })
			.from(patientBonusBalances)
			.where(
				and(
					eq(patientBonusBalances.organizationId, p.orgId),
					inArray(patientBonusBalances.patientId, sortedMemberIds),
				),
			)
			.orderBy(asc(patientBonusBalances.patientId))
			.for("update");

		for (const mid of sortedMemberIds) {
			await processPatientExpiredBonuses(tx, p.orgId, mid);
		}

		const balances = await tx
			.select()
			.from(patientBonusBalances)
			.where(
				and(
					eq(patientBonusBalances.organizationId, p.orgId),
					inArray(patientBonusBalances.patientId, sortedMemberIds),
				),
			)
			.orderBy(asc(patientBonusBalances.patientId))
			.for("update");

		const balMap = new Map<string, { activeKop: number; spentKop: number; earnedKop: number }>();
		let totalActiveKop = 0;
		for (const b of balances) {
			const activeKop = parseKopecks(b.activePoints ?? 0);
			const spentKop = parseKopecks(b.lifetimeSpentPoints ?? 0);
			const earnedKop = parseKopecks(b.lifetimeEarnedPoints ?? 0);
			balMap.set(b.patientId, { activeKop, spentKop, earnedKop });
			totalActiveKop += activeKop;
		}

		const totalActivePoints = Number(kopecksToNumericString(totalActiveKop));
		if (effectiveInvoiceAmountRub !== undefined && effectiveInvoiceAmountRub > 0) {
			const targetBal = balMap.get(p.targetPatientId);
			const sponsorBal = balMap.get(p.sponsorPatientId);
			const effectiveLifetimeSpentKop = Math.max(
				targetBal?.spentKop ?? 0,
				sponsorBal?.spentKop ?? 0,
			);
			const effectiveLifetimeEarnedKop = Math.max(
				targetBal?.earnedKop ?? 0,
				sponsorBal?.earnedKop ?? 0,
			);
			const coverage = evaluateLoyaltyRedemptionCoverage({
				hasFamilyGroup: Boolean(familyGroupId),
				lifetimeSpentPoints: kopecksToNumericString(effectiveLifetimeSpentKop),
				lifetimeEarnedPoints: kopecksToNumericString(effectiveLifetimeEarnedKop),
				invoiceAmountRub: effectiveInvoiceAmountRub,
				availablePoints: totalActivePoints,
				allowFullCoverage: p.allowFullCoverage,
			});
			if (p.pointsToRedeem > coverage.maxAllowedPoints) {
				return {
					invalidInvoice: true as const,
					message: `Превышен лимит покрытия баллами (${coverage.maxAllowedPoints} б., не более ${coverage.maxCoveragePercent}% от счёта)`,
					code: 400,
				};
			}
		}

		if (totalActiveKop < pointsToRedeemKop) {
			return {
				insufficientPoints: true as const,
				activePoints: totalActivePoints,
			};
		}

		// Каскадный порядок расходования: сначала целевой пациент, затем спонсор, затем остальные
		const deductionOrder: string[] = [];
		if (allMemberIds.includes(p.targetPatientId)) {
			deductionOrder.push(p.targetPatientId);
		}
		if (p.sponsorPatientId !== p.targetPatientId && allMemberIds.includes(p.sponsorPatientId)) {
			deductionOrder.push(p.sponsorPatientId);
		}
		for (const mid of allMemberIds) {
			if (!deductionOrder.includes(mid)) {
				deductionOrder.push(mid);
			}
		}

		let paymentId: string | null = null;
		let invoiceStatusUpdated = false;
		if (p.invoiceId) {
			const redeemedRubExact = Number(kopecksToNumericString(pointsToRedeemKop));
			const [payment] = await tx
				.insert(payments)
				.values({
					organizationId: p.orgId,
					patientId: p.targetPatientId,
					documentId: p.invoiceId,
					invoiceId: p.invoiceId,
					amountKopecks: BigInt(pointsToRedeemKop),
					method: "other",
					status: "paid",
					paidAt: new Date(),
					note: `Оплата семейными баллами (${redeemedRubExact} б.)`,
					clientMutationId: p.clientMutationId || null,
				})
				.returning({ id: payments.id });
			paymentId = payment?.id ?? null;

			const rec = await reconcileInvoiceBalanceInDb(tx, p.orgId, p.invoiceId);
			invoiceStatusUpdated = rec.isFullyPaid;
		}

		let remainingToDeductKop = pointsToRedeemKop;
		let firstTxId = "family-redemption";
		let isFirstTx = true;

		for (const mid of deductionOrder) {
			if (remainingToDeductKop <= 0) break;
			const cur = balMap.get(mid) ?? { activeKop: 0, spentKop: 0 };
			const deductForMemberKop = Math.min(cur.activeKop, remainingToDeductKop);
			if (deductForMemberKop <= 0) continue;

			const newActiveKop = Math.max(0, cur.activeKop - deductForMemberKop);
			const newSpentKop = sumKopecks([cur.spentKop, deductForMemberKop]);
			const newActiveStr = kopecksToNumericString(newActiveKop);
			const newSpentStr = kopecksToNumericString(newSpentKop);

			await tx
				.update(patientBonusBalances)
				.set({
					activePoints: newActiveStr,
					lifetimeSpentPoints: newSpentStr,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(patientBonusBalances.organizationId, p.orgId),
						eq(patientBonusBalances.patientId, mid),
					),
				);

			await deductUnspentPointsFifo(tx, {
				orgId: p.orgId,
				patientId: mid,
				pointsToDeduct: Number(kopecksToNumericString(deductForMemberKop)),
			});

			const mutationIdForTx =
				isFirstTx && p.clientMutationId
					? p.clientMutationId
					: p.clientMutationId
						? `${p.clientMutationId}:${mid}`
						: null;

			const [txRecord] = await tx
				.insert(bonusTransactions)
				.values({
					organizationId: p.orgId,
					patientId: mid,
					amountPoints: kopecksToNumericString(-deductForMemberKop),
					balanceAfterPoints: newActiveStr,
					type: "redemption_payment",
					relatedPaymentId: paymentId || null,
					relatedInvoiceId: p.invoiceId || null,
					clientMutationId: mutationIdForTx,
					description: p.description,
					createdById: p.createdById ?? null,
				})
				.returning();

			if (isFirstTx && txRecord) {
				firstTxId = txRecord.id;
				isFirstTx = false;
			}

			remainingToDeductKop -= deductForMemberKop;
		}

		const totalRemainingPoolKop = Math.max(0, totalActiveKop - pointsToRedeemKop);
		const redeemedRubExact = Number(kopecksToNumericString(pointsToRedeemKop));

		return {
			success: true as const,
			redeemedPoints: redeemedRubExact,
			discountRub: redeemedRubExact,
			remainingPoolPoints: Number(kopecksToNumericString(totalRemainingPoolKop)),
			paymentId,
			invoiceStatusUpdated,
			transactionId: firstTxId,
		};
	};

	const execTenant = () =>
		p.txClient ? withSavepoint(p.txClient, runInTx) : withTenantWriteCtx(p.orgId, runInTx);

	if (p.clientMutationId) {
		try {
			return await execTenant();
		} catch (err) {
			if (isPgUniqueViolation(err)) {
				const clientMutationId = p.clientMutationId;
				const lookupReplay = async (tx: TenantDb) => {
					const [existingTx] = await tx
						.select()
						.from(bonusTransactions)
						.where(
							and(
								eq(bonusTransactions.organizationId, p.orgId),
								eq(bonusTransactions.clientMutationId, clientMutationId),
							),
						)
						.limit(1);
					if (!existingTx) return null;
					if (existingTx.type !== "redemption_payment") {
						return {
							invalidInvoice: true as const,
							message: "Ключ идемпотентности уже использован для другой бонусной операции",
							code: 409,
						};
					}
					const redeemedPts = Math.abs(Number(existingTx.amountPoints));
					const poolIds = await resolveFamilyPoolMemberIdsForReplay(
						tx,
						p.orgId,
						p.targetPatientId,
						p.sponsorPatientId,
					);
					if (!poolIds.includes(existingTx.patientId)) {
						return {
							invalidInvoice: true as const,
							message: "Ключ идемпотентности уже использован для другой семейной группы",
							code: 409,
						};
					}
					const remainingPoolPoints = await computeFamilyPoolBalancePoints(tx, p.orgId, poolIds);
					return {
						success: true as const,
						replayed: true as const,
						redeemedPoints: redeemedPts,
						discountRub: redeemedPts,
						remainingPoolPoints,
						paymentId: existingTx.relatedPaymentId,
						transactionId: existingTx.id,
					};
				};
				const replayed = p.txClient
					? await lookupReplay(p.txClient)
					: await withTenantReadCtx(p.orgId, lookupReplay);
				if (replayed) return replayed;
			}
			throw err;
		}
	}

	return execTenant();
}
