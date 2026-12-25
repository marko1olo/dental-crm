/**
 * apps/api/src/routes/cashbox/paymentStages/depositAndFamilyStage.ts
 *
 * Stage 3: Advance Deposit Topup, Ledger Verification, FIFO Deduction & Family Wallet.
 * Governed by Mandate 8e, 8n, 8bm, 8bo (54-FZ & Clinical Autonomy).
 */

import { and, asc, eq, inArray, isNull, or } from "drizzle-orm";
import {
	kopecksToNumericString,
	kopecksToRubles,
	parseKopecks,
} from "@dental/shared";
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
import { FamilyWalletError } from "../../../services/familyWallet/familyWalletTypes.js";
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
			ctx.topupPrevBalKop = fg.balanceKopecks != null && (Number(fg.balanceKopecks) !== 0 || !fg.balance || parseKopecks(fg.balance) === 0)
				? BigInt(fg.balanceKopecks)
				: BigInt(parseKopecks(fg.balance ?? 0));
			// [C2b] Клэмп (зеркало персонального S12-02, образец — advanceDebitOp.ts):
			// если этим же платежом часть суммы уходит на списание с семейного баланса
			// (requiredDepositKopecks), кредитуется только остаток — иначе семейный
			// кошелёк оплатил бы сам себя собственным только что созданным кредитом.
			const selfFamilySpendKop =
				requiredDepositKopecks > 0n && patientRow ? requiredDepositKopecks : 0n;
			const topupCreditKop =
				totalKopecks > selfFamilySpendKop
					? totalKopecks - selfFamilySpendKop
					: 0n;
			ctx.topupNewBalKop = ctx.topupPrevBalKop + topupCreditKop;
			const newBalanceStr = kopecksToNumericString(Number(ctx.topupNewBalKop));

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
			// [S12-02] Клэмп (образец — advanceDebitOp.ts): если этим же платежом часть
			// суммы уходит на списание с депозита (requiredDepositKopecks), в unallocated
			// пополнение попадает только остаток — иначе депозит оплатил бы сам себя.
			const topupKopecks =
				totalKopecks > requiredDepositKopecks
					? totalKopecks - requiredDepositKopecks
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

	// 2. Списание с депозита / семейного баланса
	if (requiredDepositKopecks > 0n && patientRow) {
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

		// Сначала проверяем личные размеченные авансы пациента (P0-2: личный депозит не перехватывается семейным пулом)
		const lockedAdvanceRows = isExplicitFamilyTarget
			? []
			: await tx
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
					.for("update");

		// [S12-02] Гард считает available без только что созданного unallocated-tagging:
		// он ещё не «деньги пациента», пока не списана его депозитная часть платежа
		const preloadAdvanceRows = selfTopupTaggingId
			? lockedAdvanceRows.filter((adv) => adv.id !== selfTopupTaggingId)
			: lockedAdvanceRows;

		let preloadAdvanceTotalKop = 0n;
		for (const adv of preloadAdvanceRows) {
			preloadAdvanceTotalKop += BigInt(adv.depositAmountKopecks ?? 0);
		}

		let targetFamilyGroupId: string | null = null;
		if (isExplicitFamilyTarget) {
			targetFamilyGroupId = body.familyGroupId || patientRow.familyGroupId || null;
		} else if (preloadAdvanceTotalKop <= 0n && patientRow.familyGroupId) {
			// Legacy/split compatibility: when personal advance is empty and patient belongs to family group
			targetFamilyGroupId = patientRow.familyGroupId;
		}

		if (
			!targetFamilyGroupId &&
			(body.method === "family_wallet" ||
				body.familyDepositAmountRub ||
				body.familyDepositAmountKopecks)
		) {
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
						or(
							eq(patientRelationships.patientId, resolvedPatientId),
							eq(patientRelationships.relatedPatientId, resolvedPatientId),
						),
					),
				)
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
				const fgBalanceKop =
					fg.balanceKopecks != null &&
					(Number(fg.balanceKopecks) !== 0 || !fg.balance || parseKopecks(fg.balance) === 0)
						? BigInt(fg.balanceKopecks)
						: BigInt(parseKopecks(fg.balance ?? 0));
				// Если семейная группа выбрана неявно (фолбэк), не перехватываем пустым семейным пулом с 0 ₽ личный депозит
				if (isExplicitFamilyTarget || fgBalanceKop > 0n) {
					lockedFamilyGroup = fg;
				}
			}
		}

		if (
			!lockedFamilyGroup &&
			(body.method === "family_wallet" ||
				body.familyDepositAmountRub ||
				body.familyDepositAmountKopecks)
		) {
			return { failure: { kind: "family_wallet_not_found" } };
		}

		ctx.lockedFamilyGroup = lockedFamilyGroup;
		ctx.isPersonalDepositSpend = !lockedFamilyGroup;
		const familyBalanceKop = lockedFamilyGroup
			? (lockedFamilyGroup.balanceKopecks != null && (Number(lockedFamilyGroup.balanceKopecks) !== 0 || !lockedFamilyGroup.balance || parseKopecks(lockedFamilyGroup.balance) === 0)
				? BigInt(lockedFamilyGroup.balanceKopecks)
				: BigInt(parseKopecks(lockedFamilyGroup.balance ?? 0)))
			: 0n;
		ctx.familyBalanceKop = familyBalanceKop;
		// [C2b] Гард считает доступный семейный баланс БЕЗ кредита текущего платежа:
		// баланс строки уже включает записанный выше топап этого же платежа, а он ещё
		// не «деньги семьи», пока не списана его платежная часть
		const guardAvailableKop =
			lockedFamilyGroup && ctx.lockedTopupFamilyGroup?.id === lockedFamilyGroup.id
				? ctx.topupPrevBalKop
				: familyBalanceKop;

		// Изоляция балансов (ROT-002): семейный депозит и личный аванс строго изолированы
		if (lockedFamilyGroup) {
			ctx.advanceRows = [];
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
						balanceKopecks: guardAvailableKop,
					},
					patientId: resolvedPatientId,
					debitKopecks: Number(requiredDepositKopecks),
				});
			} catch (err) {
				if (err instanceof FamilyWalletError) {
					if (err.statusCode === 402) {
						return {
							failure: {
								kind: "insufficient_deposit",
								availableRub: kopecksToNumericString(Number(guardAvailableKop)),
								requiredRub: kopecksToNumericString(Number(requiredDepositKopecks)),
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

			if (guardAvailableKop < requiredDepositKopecks) {
				const availableRub = kopecksToNumericString(Number(guardAvailableKop));
				const requiredRub = kopecksToNumericString(Number(requiredDepositKopecks));
				return {
					failure: {
						kind: "insufficient_deposit",
						availableRub,
						requiredRub,
						isFamilyWallet: true,
					},
				};
			}

			const newFamilyBalKop = familyBalanceKop - requiredDepositKopecks;
			const newFamilyBalStr = kopecksToNumericString(Number(newFamilyBalKop));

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
						availableRub: kopecksToNumericString(Number(guardAvailableKop)),
						requiredRub: kopecksToNumericString(Number(requiredDepositKopecks)),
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
		} else {
			const advanceRows = preloadAdvanceRows;
			ctx.advanceRows = advanceRows;
			const advanceTotalKop = preloadAdvanceTotalKop;

			// Доступный личный аванс: при наличии размеченных записей — их точная сумма (без холостых SELECT по леджеру и без Promise.all на tx);
			// иначе — подтверждённое сальдо переплаты по леджеру.
			let personalAvailableKop: bigint;
			if (advanceRows.length > 0) {
				personalAvailableKop = advanceTotalKop;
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
						unitPriceRub: kopecksToRubles(Number(item.unitPriceKopecks ?? 0)),
						discountRub: kopecksToRubles(Number(item.discountKopecks ?? 0)),
					})),
					patientPayments.map((p) => ({
						...p,
						amountRub: kopecksToRubles(Number(p.amountKopecks ?? 0)),
					})),
					{ organizationId: orgId },
				);
				const ledgerOverpaidKop = BigInt(clinicOwesPatientKopecks(ledger));
				personalAvailableKop = ledgerOverpaidKop > 0n ? ledgerOverpaidKop : 0n;
			}

			if (personalAvailableKop < requiredDepositKopecks) {
				const availableRub = kopecksToNumericString(Number(personalAvailableKop));
				const requiredRub = kopecksToNumericString(Number(requiredDepositKopecks));
				return {
					failure: {
						kind: "insufficient_deposit",
						availableRub,
						requiredRub,
						isFamilyWallet: body.method === "family_wallet",
					},
				};
			}

			// Пакетное FIFO-списание с размеченных авансов (N -> 1..2 SQL round-trips, без float round-trip)
			let remainingToDeductKop = requiredDepositKopecks;
			const fullySpentIds: string[] = [];
			let partialUpdate: { id: string; nextAdvKop: bigint } | null = null;
			for (const adv of advanceRows) {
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
				remainingToDeductKop = 0n;
			}
		}
	}

	return { success: true };
}
