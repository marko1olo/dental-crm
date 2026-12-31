/**
 * apps/api/src/routes/cashbox/paymentStages/depositAndFamilyStage.ts
 *
 * Stage 3: Advance Deposit Topup, Ledger Verification, FIFO Deduction & Family Wallet.
 * Governed by Mandate 8e, 8n, 8bm, 8bo (54-FZ & Clinical Autonomy).
 */

import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
	kopecksToNumericString,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import {
	advanceDepositTaggings,
	familyGroups,
	patientRelationships,
	payments,
	treatmentItems,
} from "../../../db/schema.js";
import {
	buildPatientLedger,
	clinicOwesPatientKopecks,
} from "../../../money/patientDebt.js";
import { onTenantTxCommit } from "../../../db/rls.js";
import { FamilyWalletError, resolveFamilyBalanceKopecks } from "../../../services/familyWallet/familyWalletTypes.js";
import { verifyFamilySpendAuthorization } from "../../../services/familyWallet/modules/familySpendAuthorization.js";
import { wsBroker } from "../../../services/websocketBroker.js";
import { chunkBatchRows } from "../../treatmentPlan/handlers/mutations/treatmentPlanBatchUpdate.js";
import type { PaymentProcessingContext, StageStepResult, TenantTransaction } from "./types.js";

export async function processDepositAndFamilyStage(
	tx: TenantTransaction,
	ctx: PaymentProcessingContext,
): Promise<StageStepResult> {
	if (ctx.isWarrantyPayment) {
		return { success: true };
	}

	const {
		orgId,
		body,
		totalKopecks,
		requiredDepositKopecks,
		resolvedPatientId,
		patientRow,
		patientName,
	} = ctx;

	const explicitFamilySplit =
		Array.isArray(body.splitTenders) &&
		body.splitTenders.some((t) => {
			const raw = t.method.trim().toLowerCase();
			return (
				raw === "family_wallet" ||
				raw === "family_balance" ||
				raw === "family_deposit" ||
				raw === "family" ||
				raw === "семейный" ||
				raw === "семейный_баланс" ||
				raw === "семейный_депозит"
			);
		});
	const isExplicitFamilyTarget =
		Boolean(body.familyGroupId) ||
		body.method === "family_wallet" ||
		(body.familyDepositAmountKopecks ?? 0) > 0 ||
		(body.familyDepositAmountRub ?? 0) > 0 ||
		explicitFamilySplit;

	let personalReqKop = 0n;
	let familyReqKop = 0n;
	if (
		ctx.requiredPersonalDepositKopecks !== undefined ||
		ctx.requiredFamilyDepositKopecks !== undefined
	) {
		personalReqKop = ctx.requiredPersonalDepositKopecks ?? 0n;
		familyReqKop = ctx.requiredFamilyDepositKopecks ?? 0n;
	} else if (requiredDepositKopecks > 0n) {
		if (isExplicitFamilyTarget) {
			familyReqKop = requiredDepositKopecks;
		} else {
			personalReqKop = requiredDepositKopecks;
		}
	}

	// [S12-02] id unallocated-tagging, созданного этим же платежом выше: гард обязан
	// считать доступный аванс БЕЗ него, иначе депозит оплачивает сам себя
	let selfTopupTaggingId: string | null = null;

	// 1. Пополнение депозита при isAdvanceDeposit === true
	if (body.isAdvanceDeposit === true) {
		if (body.familyGroupId) {
			const [fg] = await tx
				.select()
				.from(familyGroups)
				.where(and(eq(familyGroups.id, body.familyGroupId), eq(familyGroups.organizationId, orgId)))
				.orderBy(asc(familyGroups.id))
				.for("update")
				.limit(1);

			if (!fg) {
				return { failure: { kind: "family_wallet_not_found" } };
			}

			ctx.lockedTopupFamilyGroup = fg;
			ctx.topupPrevBalKop = resolveFamilyBalanceKopecks(fg);
			// [C2b] Клэмп (зеркало персонального S12-02): кредитуется только остаток
			// за вычетом семейного списания текущего платежа.
			const selfFamilySpendKop =
				familyReqKop > 0n && patientRow ? familyReqKop : 0n;
			const topupCreditKop =
				totalKopecks > selfFamilySpendKop
					? totalKopecks - selfFamilySpendKop
					: 0n;
			ctx.topupNewBalKop = ctx.topupPrevBalKop + topupCreditKop;
			const newBalanceStr = kopecksToNumericString(ctx.topupNewBalKop);

			await tx
				.update(familyGroups)
				.set({
					balance: newBalanceStr,
					balanceKopecks: ctx.topupNewBalKop,
					updatedAt: new Date(),
				})
				.where(and(eq(familyGroups.id, fg.id), eq(familyGroups.organizationId, orgId)));

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "FAMILY_BALANCE_UPDATED",
					payload: {
						organizationId: orgId,
						familyGroupId: fg.id,
						balance: newBalanceStr,
					},
				});
			});
		} else if (resolvedPatientId) {
			// [S12-02] Клэмп: в unallocated попадает только остаток за вычетом личного списания.
			const topupKopecks =
				totalKopecks > personalReqKop
					? totalKopecks - personalReqKop
					: 0n;
			if (topupKopecks > 0n) {
				const [insertedTagging] = await tx
					.insert(advanceDepositTaggings)
					.values({
						organizationId: orgId,
						patientId: resolvedPatientId,
						patientName: patientRow?.fullName || patientName,
						depositAmountKopecks: topupKopecks,
						taggedTargetType: "patient_deposit",
						taggedTargetName: body.note?.trim() || "Внесение авансового депозита",
						allocationStatus: "unallocated",
					})
					.returning({ id: advanceDepositTaggings.id });
				selfTopupTaggingId = insertedTagging?.id ?? null;
			}
		}
	}

	// 2. Списание с личного депозита и/или семейного баланса (строго раздельные суммы)
	if ((personalReqKop > 0n || familyReqKop > 0n) && patientRow) {
		let effectivePersonalReqKop = personalReqKop;
		let effectiveFamilyReqKop = familyReqKop;

		// 2a. Блокируем личные размеченные авансы пациента (если есть личное списание)
		const lockedAdvanceRows =
			effectivePersonalReqKop > 0n
				? await tx
						.select()
						.from(advanceDepositTaggings)
						.where(
							and(
								eq(advanceDepositTaggings.organizationId, orgId),
								or(
									eq(advanceDepositTaggings.patientId, resolvedPatientId),
									and(
										isNull(advanceDepositTaggings.patientId),
										eq(advanceDepositTaggings.patientName, patientRow.fullName || ""),
									),
								),
								inArray(advanceDepositTaggings.allocationStatus, [
									"unallocated",
									"pinned",
								]),
							),
						)
						.orderBy(asc(advanceDepositTaggings.id))
						.for("update")
				: [];

		// [S12-02] Гард считает available без только что созданного unallocated-tagging
		const preloadAdvanceRows = selfTopupTaggingId
			? lockedAdvanceRows.filter((adv) => adv.id !== selfTopupTaggingId)
			: lockedAdvanceRows;

		let preloadAdvanceTotalKop = 0n;
		for (const adv of preloadAdvanceRows) {
			preloadAdvanceTotalKop += BigInt(adv.depositAmountKopecks ?? 0);
		}

		// Legacy compatibility: when ONLY personal deposit was requested (no explicit family split),
		// personal advances are empty, and patient belongs to a funded family group.
		let allowLegacyFamilyFallback = false;
		let targetFamilyGroupId: string | null = null;
		if (effectiveFamilyReqKop > 0n) {
			targetFamilyGroupId = body.familyGroupId || patientRow.familyGroupId || null;
		} else if (
			effectivePersonalReqKop > 0n &&
			!isExplicitFamilyTarget &&
			preloadAdvanceTotalKop <= 0n &&
			patientRow.familyGroupId
		) {
			allowLegacyFamilyFallback = true;
			targetFamilyGroupId = patientRow.familyGroupId;
		}

		if (!targetFamilyGroupId && effectiveFamilyReqKop > 0n) {
			const [relHead] = await tx
				.select({ familyGroupId: familyGroups.id })
				.from(patientRelationships)
				.innerJoin(
					familyGroups,
					and(
						eq(familyGroups.organizationId, orgId),
						or(
							eq(familyGroups.headPatientId, patientRelationships.patientId),
							eq(familyGroups.headPatientId, patientRelationships.relatedPatientId),
						),
					),
				)
				.where(
					and(
						eq(patientRelationships.organizationId, orgId),
						eq(patientRelationships.canSpendFamilyWallet, true),
						or(
							eq(patientRelationships.patientId, resolvedPatientId),
							eq(patientRelationships.relatedPatientId, resolvedPatientId),
						),
					),
				)
				.orderBy(asc(familyGroups.id))
				.limit(1);

			if (relHead) {
				targetFamilyGroupId = relHead.familyGroupId;
			} else {
				return { failure: { kind: "family_wallet_not_found" } };
			}
		}

		let lockedFamilyGroup: typeof familyGroups.$inferSelect | null = null;
		if (targetFamilyGroupId) {
			const [fg] = await tx
				.select()
				.from(familyGroups)
				.where(
					and(
						eq(familyGroups.id, targetFamilyGroupId),
						eq(familyGroups.organizationId, orgId),
					),
				)
				.orderBy(asc(familyGroups.id))
				.for("update")
				.limit(1);
			if (fg) {
				const fgBalanceKop = resolveFamilyBalanceKopecks(fg);
				if (effectiveFamilyReqKop > 0n) {
					lockedFamilyGroup = fg;
				} else if (allowLegacyFamilyFallback && fgBalanceKop > 0n) {
					lockedFamilyGroup = fg;
					effectiveFamilyReqKop = effectivePersonalReqKop;
					effectivePersonalReqKop = 0n;
				}
			}
		}

		if (!lockedFamilyGroup && effectiveFamilyReqKop > 0n) {
			return { failure: { kind: "family_wallet_not_found" } };
		}

		ctx.lockedFamilyGroup = lockedFamilyGroup;
		ctx.isPersonalDepositSpend = effectivePersonalReqKop > 0n && effectiveFamilyReqKop === 0n;
		const familyBalanceKop = lockedFamilyGroup
			? resolveFamilyBalanceKopecks(lockedFamilyGroup)
			: 0n;
		ctx.familyBalanceKop = familyBalanceKop;
		const guardAvailableKop =
			lockedFamilyGroup && ctx.lockedTopupFamilyGroup?.id === lockedFamilyGroup.id
				? ctx.topupPrevBalKop
				: familyBalanceKop;

		// 2b. Валидируем личный аванс ДО любых списаний
		let personalAvailableKop = 0n;
		if (effectivePersonalReqKop > 0n) {
			if (preloadAdvanceRows.length > 0) {
				personalAvailableKop = preloadAdvanceTotalKop;
			} else {
				const patientCharges = await tx
					.select({
						patientId: treatmentItems.patientId,
						status: treatmentItems.status,
						unitPriceKopecks: treatmentItems.unitPriceKopecks,
						quantity: treatmentItems.quantity,
						discountKopecks: treatmentItems.discountKopecks,
					})
					.from(treatmentItems)
					.where(
						and(
							eq(treatmentItems.organizationId, orgId),
							eq(treatmentItems.patientId, resolvedPatientId),
						),
					);
				const patientPayments = await tx
					.select({
						patientId: payments.patientId,
						status: payments.status,
						method: payments.method,
						amountKopecks: payments.amountKopecks,
						fiscalReceipt: payments.fiscalReceipt,
					})
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, orgId),
							eq(payments.patientId, resolvedPatientId),
						),
					);

				const ledger = buildPatientLedger(
					resolvedPatientId,
					patientCharges.map((item) => ({
						patientId: item.patientId,
						status: item.status,
						quantity: item.quantity,
						unitPriceRub: kopecksToNumericString(
							requireSafeKopecksNumber(
								item.unitPriceKopecks,
								"treatmentItems.unitPriceKopecks",
							),
						),
						discountRub: kopecksToNumericString(
							requireSafeKopecksNumber(
								item.discountKopecks,
								"treatmentItems.discountKopecks",
							),
						),
					})),
					patientPayments.map((p) => ({
						...p,
						amountKopecks: BigInt(
							requireSafeKopecksNumber(
								p.amountKopecks,
								"payments.amountKopecks",
							),
						),
					})),
					{ organizationId: orgId },
				);
				const ledgerOverpaidKop = BigInt(clinicOwesPatientKopecks(ledger));
				personalAvailableKop = ledgerOverpaidKop > 0n ? ledgerOverpaidKop : 0n;
			}

			if (personalAvailableKop < effectivePersonalReqKop) {
				return {
					failure: {
						kind: "insufficient_deposit",
						availableRub: kopecksToNumericString(personalAvailableKop),
						requiredRub: kopecksToNumericString(effectivePersonalReqKop),
						isFamilyWallet: false,
					},
				};
			}
		}

		// 2c. Валидируем и списываем семейный баланс (если нужен)
		if (effectiveFamilyReqKop > 0n && lockedFamilyGroup) {
			const effectiveOwnerId =
				lockedFamilyGroup.headPatientId ||
				lockedFamilyGroup.primaryPatientId ||
				(patientRow?.familyGroupId === lockedFamilyGroup.id ? resolvedPatientId : null);

			try {
				await verifyFamilySpendAuthorization({
					tx,
					organizationId: orgId,
					family: {
						...lockedFamilyGroup,
						headPatientId: effectiveOwnerId,
						balance: kopecksToNumericString(guardAvailableKop),
						balanceKopecks: guardAvailableKop,
					},
					patientId: resolvedPatientId,
					debitKopecks: requireSafeKopecksNumber(
						effectiveFamilyReqKop,
						"requiredFamilyDepositKopecks",
					),
				});
			} catch (err) {
				if (err instanceof FamilyWalletError) {
					if (err.statusCode === 402) {
						return {
							failure: {
								kind: "insufficient_deposit",
								availableRub: kopecksToNumericString(guardAvailableKop),
								requiredRub: kopecksToNumericString(effectiveFamilyReqKop),
								isFamilyWallet: true,
							},
						};
					}
					return {
						failure: {
							kind: "unauthorized_family_spend",
							reason: err.message,
						},
					};
				}
				throw err;
			}

			if (guardAvailableKop < effectiveFamilyReqKop) {
				return {
					failure: {
						kind: "insufficient_deposit",
						availableRub: kopecksToNumericString(guardAvailableKop),
						requiredRub: kopecksToNumericString(effectiveFamilyReqKop),
						isFamilyWallet: true,
					},
				};
			}

			// [C2b] Mirror of personal S12-02 pinned in cashboxDepositPaymentIntegrity.test.ts (в):
			// topup above already credited `total - spend` (re-locked into `familyBalanceKop`),
			// then spend deducts `effectiveFamilyReqKop`, yielding `prev + credited - spent`.
			// Note: if business policy forbids charging the wallet for its own pure topup,
			// coordinate S12-02 + C2b (в) together rather than diverging here.
			const newFamilyBalKop = familyBalanceKop - effectiveFamilyReqKop;
			const newFamilyBalStr = kopecksToNumericString(newFamilyBalKop);

			const [updatedFamily] = await tx
				.update(familyGroups)
				.set({
					balance: newFamilyBalStr,
					balanceKopecks: newFamilyBalKop,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(familyGroups.id, lockedFamilyGroup.id),
						eq(familyGroups.organizationId, orgId),
					),
				)
				.returning({ id: familyGroups.id, balanceKopecks: familyGroups.balanceKopecks });

			if (!updatedFamily || updatedFamily.balanceKopecks < 0n) {
				return {
					failure: {
						kind: "insufficient_deposit",
						availableRub: kopecksToNumericString(guardAvailableKop),
						requiredRub: kopecksToNumericString(effectiveFamilyReqKop),
						isFamilyWallet: true,
					},
				};
			}

			onTenantTxCommit(() => {
				wsBroker.broadcastToOrganization(orgId, {
					type: "FAMILY_BALANCE_UPDATED",
					payload: {
						organizationId: orgId,
						familyGroupId: lockedFamilyGroup.id,
						balance: newFamilyBalStr,
					},
				});
			});
		}

		// 2d. Пакетное FIFO-списание с личных размеченных авансов (если нужно)
		if (effectivePersonalReqKop > 0n) {
			ctx.advanceRows = preloadAdvanceRows;
			let remainingToDeductKop = effectivePersonalReqKop;
			const fullySpentIds: string[] = [];
			let partialUpdate: { id: string; nextAdvKop: bigint } | null = null;
			for (const adv of preloadAdvanceRows) {
				if (remainingToDeductKop <= 0n) break;
				const advKop = BigInt(adv.depositAmountKopecks ?? 0);
				if (advKop <= remainingToDeductKop) {
					remainingToDeductKop -= advKop;
					fullySpentIds.push(adv.id);
				} else {
					const nextAdvKop = advKop - remainingToDeductKop;
					remainingToDeductKop = 0n;
					partialUpdate = { id: adv.id, nextAdvKop };
				}
			}

			if (fullySpentIds.length > 0) {
				for (const chunkIds of chunkBatchRows(fullySpentIds)) {
					await tx
						.update(advanceDepositTaggings)
						.set({
							allocationStatus: "spent",
							depositAmountKopecks: 0n,
						})
						.where(
							and(
								eq(advanceDepositTaggings.organizationId, orgId),
								inArray(advanceDepositTaggings.id, chunkIds),
							),
						);
				}
			}
			if (partialUpdate) {
				await tx
					.update(advanceDepositTaggings)
					.set({
						depositAmountKopecks: partialUpdate.nextAdvKop,
					})
					.where(
						and(
							eq(advanceDepositTaggings.id, partialUpdate.id),
							eq(advanceDepositTaggings.organizationId, orgId),
						),
					);
			}

			// [DEF-DEP-01] Зачёт аванса по леджеру соло-пациента без предварительного тегирования
			if (remainingToDeductKop > 0n) {
				await tx.insert(advanceDepositTaggings).values({
					organizationId: orgId,
					patientId: resolvedPatientId,
					patientName: patientRow?.fullName || "Розничный покупатель",
					depositAmountKopecks: remainingToDeductKop,
					taggedTargetType: "treatment_plan",
					taggedTargetName: `Зачёт аванса по леджеру (счёт ${body.invoiceId || "б/н"})`,
					allocationStatus: "spent",
				});
			}
		} else {
			ctx.advanceRows = [];
		}
	}

	return { success: true };
}
