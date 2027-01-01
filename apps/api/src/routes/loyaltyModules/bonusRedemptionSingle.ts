import {
	kopecksToNumericString,
	parseKopecks,
	sumKopecks,
} from "@dental/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import { withSavepoint, withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../../db/rls.js";
import {
	bonusTransactions,
	patientBonusBalances,
	patientInvoices,
	patients,
	payments,
} from "../../db/schema.js";
import { reconcileInvoiceBalanceInDb } from "../billingRoutes/invoiceBalanceReconciler.js";
import { deductUnspentPointsFifo, processPatientExpiredBonuses } from "./bonusBalanceService.js";
import {
	evaluateLoyaltyRedemptionCoverage,
	isPgUniqueViolation,
	lockAndResolveLoyaltyInvoice,
	resolveCanonicalInvoiceTotalKop,
} from "./bonusRedemptionUtils.js";

export interface ExecuteRedeemParams {
	readonly orgId: string;
	readonly patientId: string;
	readonly invoiceId?: string | null | undefined;
	readonly invoiceAmountRub: number;
	readonly pointsToRedeem: number;
	readonly allowFullCoverage?: boolean | undefined;
	readonly clientMutationId?: string | undefined;
	readonly description: string;
	readonly createdById?: string | null | undefined;
	readonly txClient?: TenantDb | undefined;
}

async function buildRedeemReplayResponse(
	tx: TenantDb,
	p: ExecuteRedeemParams,
	existingTx: typeof bonusTransactions.$inferSelect,
) {
	const redeemedPts = Math.abs(Number(existingTx.amountPoints));
	const redeemedKop = parseKopecks(redeemedPts);
	let invoiceAmountKop = parseKopecks(p.invoiceAmountRub);
	const targetInvoiceId = existingTx.relatedInvoiceId ?? p.invoiceId;
	if (targetInvoiceId) {
		const [inv] = await tx
			.select({
				totalPriceKopecks: patientInvoices.totalPriceKopecks,
			})
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.organizationId, p.orgId),
					eq(patientInvoices.id, targetInvoiceId),
				),
			)
			.limit(1);
		if (inv) {
			invoiceAmountKop = resolveCanonicalInvoiceTotalKop(inv);
		}
	}
	const remainingInvoicePaymentKop = Math.max(0, invoiceAmountKop - redeemedKop);
	const remainingInvoicePaymentRub = Number(kopecksToNumericString(remainingInvoicePaymentKop));
	return {
		success: true as const,
		replayed: true as const,
		redeemedPoints: redeemedPts,
		discountRub: redeemedPts,
		remainingInvoicePaymentRub,
		newActivePoints: Number(existingTx.balanceAfterPoints),
		paymentId: existingTx.relatedPaymentId,
		invoiceStatusUpdated: false,
		transactionId: existingTx.id,
	};
}

export async function executeBonusRedeem(p: ExecuteRedeemParams) {
	if (!Number.isFinite(p.pointsToRedeem) || p.pointsToRedeem <= 0) {
		return {
			invalidInvoice: true as const,
			message: "Количество списываемых бонусов должно быть строго больше нуля",
			code: 400,
		};
	}
	const runInTx = async (tx: TenantDb) => {
		if (p.clientMutationId) {
			await tx.execute(
				sql`SELECT pg_advisory_xact_lock(hashtext(${p.orgId} || ':bonus_redeem:' || ${p.clientMutationId}))`,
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
				if (existingTx.type !== "redemption_payment" || existingTx.patientId !== p.patientId) {
					return {
						invalidInvoice: true as const,
						message: "Ключ идемпотентности уже использован для другой бонусной операции или другого пациента",
						code: 409,
					};
				}
				return buildRedeemReplayResponse(tx, p, existingTx);
			}
		}

		const [patient] = await tx
			.select({ id: patients.id, familyGroupId: patients.familyGroupId })
			.from(patients)
			.where(and(eq(patients.organizationId, p.orgId), eq(patients.id, p.patientId)))
			.orderBy(asc(patients.id))
			.limit(1)
			.for("no key update");
		if (!patient) return { notFound: true as const };

		await processPatientExpiredBonuses(tx, p.orgId, p.patientId);

		const [balance] = await tx
			.select()
			.from(patientBonusBalances)
			.where(
				and(
					eq(patientBonusBalances.organizationId, p.orgId),
					eq(patientBonusBalances.patientId, p.patientId),
				),
			)
			.orderBy(asc(patientBonusBalances.id))
			.limit(1)
			.for("update");

		let effectiveInvoiceAmountRub = p.invoiceAmountRub;
		if (p.invoiceId) {
			const invRes = await lockAndResolveLoyaltyInvoice(tx, {
				orgId: p.orgId,
				invoiceId: p.invoiceId,
				allowedPatientIds: [p.patientId],
			});
			if (!invRes.ok) {
				return { invalidInvoice: true as const, message: invRes.message, code: invRes.code };
			}
			effectiveInvoiceAmountRub = invRes.invoiceTotalRub;
		}

		const activePointsKop = parseKopecks(balance?.activePoints ?? 0);
		const activePoints = Number(kopecksToNumericString(activePointsKop));
		const coverage = evaluateLoyaltyRedemptionCoverage({
			hasFamilyGroup: Boolean(patient.familyGroupId),
			lifetimeSpentPoints: balance?.lifetimeSpentPoints,
			lifetimeEarnedPoints: balance?.lifetimeEarnedPoints,
			invoiceAmountRub: effectiveInvoiceAmountRub,
			availablePoints: activePoints,
			allowFullCoverage: p.allowFullCoverage,
		});

		if (p.pointsToRedeem > coverage.maxAllowedPoints) {
			return { limitExceeded: true as const, maxAllowedPoints: coverage.maxAllowedPoints };
		}
		if (p.pointsToRedeem > activePoints) {
			return { insufficientPoints: true as const, activePoints };
		}

		const pointsToRedeemKop = parseKopecks(p.pointsToRedeem);
		const currentLifetimeSpentKop = parseKopecks(balance?.lifetimeSpentPoints ?? 0);

		const newActivePointsKop = Math.max(0, activePointsKop - pointsToRedeemKop);
		const newLifetimeSpentKop = sumKopecks([currentLifetimeSpentKop, pointsToRedeemKop]);
		const newActivePointsStr = kopecksToNumericString(newActivePointsKop);
		const newLifetimeSpentStr = kopecksToNumericString(newLifetimeSpentKop);
		const newActivePoints = Number(newActivePointsStr);
		const redeemedAmountRubExact = Number(kopecksToNumericString(pointsToRedeemKop));

		await tx
			.update(patientBonusBalances)
			.set({
				activePoints: newActivePointsStr,
				lifetimeSpentPoints: newLifetimeSpentStr,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(patientBonusBalances.organizationId, p.orgId),
					eq(patientBonusBalances.patientId, p.patientId),
				),
			);

		await deductUnspentPointsFifo(tx, {
			orgId: p.orgId,
			patientId: p.patientId,
			pointsToDeduct: p.pointsToRedeem,
		});

		let paymentId: string | null = null;
		let invoiceStatusUpdated = false;

		if (p.invoiceId) {
			const [payment] = await tx
				.insert(payments)
				.values({
					organizationId: p.orgId,
					patientId: p.patientId,
					documentId: p.invoiceId,
					invoiceId: p.invoiceId,
					amountKopecks: BigInt(pointsToRedeemKop),
					method: "other",
					status: "paid",
					paidAt: new Date(),
					note: `Оплата баллами (${redeemedAmountRubExact} б.)`,
					clientMutationId: p.clientMutationId || null,
				})
				.returning({ id: payments.id });
			paymentId = payment?.id ?? null;

			const rec = await reconcileInvoiceBalanceInDb(tx, p.orgId, p.invoiceId);
			invoiceStatusUpdated = rec.isFullyPaid;
		}

		const [txRecord] = await tx
			.insert(bonusTransactions)
			.values({
				organizationId: p.orgId,
				patientId: p.patientId,
				amountPoints: kopecksToNumericString(-pointsToRedeemKop),
				balanceAfterPoints: newActivePointsStr,
				type: "redemption_payment",
				relatedPaymentId: paymentId || null,
				relatedInvoiceId: p.invoiceId || null,
				clientMutationId: p.clientMutationId || null,
				description: p.description,
				createdById: p.createdById ?? null,
			})
			.returning();

		const effectiveInvoiceKop = parseKopecks(effectiveInvoiceAmountRub);
		const remainingInvoicePaymentKop = Math.max(0, effectiveInvoiceKop - pointsToRedeemKop);
		const remainingInvoicePaymentRub = Number(
			kopecksToNumericString(remainingInvoicePaymentKop),
		);

		return {
			success: true as const,
			redeemedPoints: redeemedAmountRubExact,
			discountRub: redeemedAmountRubExact,
			remainingInvoicePaymentRub,
			newActivePoints,
			paymentId,
			invoiceStatusUpdated,
			transactionId: txRecord?.id || "redemption",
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
					if (existingTx.type !== "redemption_payment" || existingTx.patientId !== p.patientId) {
						return {
							invalidInvoice: true as const,
							message: "Ключ идемпотентности уже использован для другой бонусной операции или другого пациента",
							code: 409,
						};
					}
					return buildRedeemReplayResponse(tx, p, existingTx);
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
