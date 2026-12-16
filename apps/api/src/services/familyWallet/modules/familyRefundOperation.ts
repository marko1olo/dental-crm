import { kopecksToNumericString, kopecksToRubles, parseKopecks } from "@dental/shared";
import { Decimal } from "decimal.js";
import { and, asc, desc, eq } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../../core/safeJson.js";
import { onTenantTxCommit, withTenantWriteCtx } from "../../../db/rls.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	familyGroups,
	fiscalReceiptQueue,
	organizations,
	patients,
	payments,
} from "../../../db/schema.js";
import { serializeBigIntsForJson } from "../../../lib/moneyBigint.js";
import { normalizeTaxationSystem } from "../../../db/settings/clinicFiscalQueries.js";
import { createApiLogger } from "../../../observability/logger.js";
import { FiscalReceiptFactory } from "../../kkt/FiscalReceiptFactory.js";
import { wsBroker } from "../../websocketBroker.js";
import { FamilyWalletError, type FamilyRefundParams, type FamilyRefundResult } from "../familyWalletTypes.js";

const familyRefundLogger = createApiLogger("familyRefundOperation");

function readTaxationSystemFromFlags(flags: unknown): unknown {
	if (!flags || typeof flags !== "object") return undefined;
	return Reflect.get(flags, "taxationSystem");
}

export async function processFamilyRefund(params: FamilyRefundParams): Promise<FamilyRefundResult> {
	const { organizationId, familyGroupId, amountRub, amountKopecks, cashBoxId, operatorId, method = "cash", clientMutationId, reasonText } = params;

	if (!organizationId) throw new FamilyWalletError("Не указан ID организации клиники", 400, "MISSING_ORG_ID");
	if (!familyGroupId) throw new FamilyWalletError("Не указан ID семейной группы", 400, "MISSING_FAMILY_ID");
	if (!clientMutationId?.trim()) {
		throw new FamilyWalletError("Ключ операции (clientMutationId) обязателен для защиты от повторных возвратов", 400, "MISSING_IDEMPOTENCY_KEY");
	}
	if (amountKopecks == null && (typeof amountRub !== "number" || !Number.isFinite(amountRub) || Number.isNaN(amountRub))) {
		throw new FamilyWalletError("Сумма возврата должна быть числом", 400, "INVALID_AMOUNT");
	}

	const refundKopecks = params.amountKopecks != null ? Number(params.amountKopecks) : parseKopecks(amountRub);
	if (refundKopecks <= 0) throw new FamilyWalletError("Сумма возврата должна быть больше 0 ₽", 400, "INVALID_AMOUNT");

	return await withTenantWriteCtx(organizationId, async (tx) => {
		const [family] = await tx
			.select()
			.from(familyGroups)
			.where(and(eq(familyGroups.id, familyGroupId), eq(familyGroups.organizationId, organizationId)))
			.orderBy(asc(familyGroups.id))
			.limit(1)
			.for("update");
		if (!family) throw new FamilyWalletError("Семейная группа не найдена", 404, "FAMILY_NOT_FOUND");

		let walletOwnerId = family.headPatientId || family.primaryPatientId;
		if (!walletOwnerId && params.patientId) {
			walletOwnerId = params.patientId;
		}
		if (!walletOwnerId) {
			throw new FamilyWalletError("Семейный кошелек не имеет назначенного владельца (headPatientId)", 400, "MISSING_WALLET_OWNER");
		}

		// DEF-FAM-02: При расторжении договора возврат депозита возвращается строго владельцу счета (главе семьи)
		if (params.patientId && params.patientId !== walletOwnerId) {
			throw new FamilyWalletError(
				"Возврат семейного депозита разрешен строго владельцу счета (главе семьи)",
				403,
				"UNAUTHORIZED_FAMILY_REFUND_RECIPIENT",
			);
		}

		const targetPatientId = walletOwnerId;

		const [existingPayment] = await tx.select().from(payments).where(and(eq(payments.organizationId, organizationId), eq(payments.clientMutationId, clientMutationId.trim()))).limit(1);
		if (existingPayment) {
			const signedExistingKopecks = Number(existingPayment.amountKopecks ?? 0);
			const existingKopecks =
				signedExistingKopecks < 0 ? -signedExistingKopecks : signedExistingKopecks;
			if (existingKopecks !== refundKopecks || existingPayment.status !== "refunded") {
				throw new FamilyWalletError("Клиентская операция уже записала другой возврат.", 409, "IDEMPOTENCY_CONFLICT");
			}
			const curBal = family.balanceKopecks != null ? Number(family.balanceKopecks) : (family.balance ? parseKopecks(family.balance) : 0);
			return {
				success: true,
				payment: existingPayment,
				previousBalanceRub: kopecksToRubles(curBal),
				newBalanceRub: kopecksToRubles(curBal),
				refundedRub: kopecksToRubles(existingKopecks),
				previousBalanceKopecks: curBal,
				newBalanceKopecks: curBal,
				refundedKopecks: existingKopecks,
				duplicate: true,
			};
		}

		const currentBalanceKopBig =
			family.balanceKopecks != null
				? family.balanceKopecks
				: BigInt(family.balance ? parseKopecks(family.balance) : 0);
		const currentBalanceKop = toSafeKopecksNumber(currentBalanceKopBig);
		if (currentBalanceKopBig < BigInt(refundKopecks)) {
			throw new FamilyWalletError(`Недостаточно средств на семейном балансе для возврата. Доступно: ${kopecksToRubles(currentBalanceKop)} ₽, требуется вернуть: ${kopecksToRubles(refundKopecks)} ₽`, 400, "INSUFFICIENT_FUNDS");
		}

		const newBalanceKopBig = currentBalanceKopBig - BigInt(refundKopecks);
		const newBalanceKop = toSafeKopecksNumber(newBalanceKopBig);
		const newBalanceStr = kopecksToNumericString(newBalanceKop);

		const [updatedFamily] = await tx
			.update(familyGroups)
			.set({
				balance: newBalanceStr,
				balanceKopecks: newBalanceKopBig,
				updatedAt: new Date(),
			})
			.where(and(eq(familyGroups.id, familyGroupId), eq(familyGroups.organizationId, organizationId)))
			.returning();
		if (!updatedFamily) throw new FamilyWalletError("Не удалось обновить баланс семейной группы", 500, "UPDATE_FAILED");

		let cashOp: typeof cashOperations.$inferSelect | undefined;
		let targetBox: typeof cashBoxes.$inferSelect | undefined;
		if (cashBoxId) {
			const [foundBox] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, organizationId)))
				.orderBy(asc(cashBoxes.id))
				.limit(1)
				.for("update");
			if (!foundBox) {
				throw new FamilyWalletError("Указанная касса не найдена", 404, "CASHBOX_NOT_FOUND");
			}
			const isNonCashMethod = method !== "cash";
			if (
				isNonCashMethod &&
				(foundBox.type === "main" || (!foundBox.isCashless && foundBox.type !== "cashless" && foundBox.type !== "sbp" && foundBox.type !== "account"))
			) {
				throw new FamilyWalletError(
					"Безналичные возвраты не могут списываться из физического наличного ящика кассы",
					400,
					"INVALID_CASHBOX_FOR_METHOD",
				);
			}
			targetBox = foundBox;
		} else if (method === "cash") {
			const [defaultMainBox] = await tx
				.select()
				.from(cashBoxes)
				.where(and(eq(cashBoxes.organizationId, organizationId), eq(cashBoxes.type, "main")))
				.orderBy(desc(cashBoxes.isMain))
				.for("update")
				.limit(1);
			targetBox = defaultMainBox;
		}

		if (targetBox) {
			const boxBalKop = Number(targetBox.balanceKopecks ?? 0);
			if (boxBalKop < refundKopecks) {
				throw new FamilyWalletError(
					`В кассе недостаточно наличных средств для возврата (в кассе: ${kopecksToRubles(boxBalKop)} ₽, требуется: ${kopecksToRubles(refundKopecks)} ₽)`,
					400,
					"INSUFFICIENT_CASHBOX_BALANCE",
				);
			}
			const newBoxBalKop = boxBalKop - refundKopecks;

			await tx.update(cashBoxes).set({
				balanceKopecks: BigInt(newBoxBalKop),
				updatedAt: new Date(),
			}).where(and(eq(cashBoxes.id, targetBox.id), eq(cashBoxes.organizationId, organizationId)));

			const [activeShift] = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, organizationId),
						eq(cashBoxShifts.cashBoxId, targetBox.id),
						eq(cashBoxShifts.status, "open"),
					),
				)
				.orderBy(asc(cashBoxShifts.id))
				.limit(1)
				.for("update");

			if (activeShift) {
				const prevExpenseKop = BigInt(activeShift.expenseTotalKopecks ?? 0n);
				const nextExpenseKop = prevExpenseKop + BigInt(refundKopecks);
				await tx
					.update(cashBoxShifts)
					.set({
						expenseTotalKopecks: nextExpenseKop,
						updatedAt: new Date(),
					})
					.where(and(eq(cashBoxShifts.id, activeShift.id), eq(cashBoxShifts.organizationId, organizationId)));
			}

			const [createdOp] = await tx.insert(cashOperations).values({
				organizationId,
				cashBoxId: targetBox.id,
				shiftId: activeShift?.id ?? null,
				operationType: "expense",
				amountKopecks: BigInt(refundKopecks),
				balanceBeforeKopecks: BigInt(boxBalKop),
				balanceAfterKopecks: BigInt(newBoxBalKop),
				reasonText: reasonText || `Возврат неиспользованного семейного депозита: ${family.name || "Семья"}`,
				patientId: targetPatientId,
				operatorId: operatorId ?? null,
			}).returning();
			cashOp = createdOp;
		}

		const [recipientPatient] = await tx
			.select({ phone: patients.phone, email: patients.email })
			.from(patients)
			.where(and(eq(patients.organizationId, organizationId), eq(patients.id, targetPatientId)))
			.limit(1);
		const customerContact = recipientPatient?.phone?.trim() || recipientPatient?.email?.trim() || null;

		const [payment] = await tx.insert(payments).values({
			organizationId, patientId: targetPatientId,
			amountKopecks: -BigInt(refundKopecks), method,
			status: "refunded", clientMutationId: clientMutationId.trim(),
			documentId: familyGroupId,
			note: reasonText?.trim() ? `Возврат с семейного депозита: ${reasonText.trim()}` : "Возврат с семейного депозита",
		}).returning();
		if (!payment) throw new FamilyWalletError("Не удалось создать запись возврата", 500, "REFUND_PAYMENT_CREATION_FAILED");

		const [orgRow] = await tx
			.select({ workspaceFeatureFlags: organizations.workspaceFeatureFlags })
			.from(organizations)
			.where(eq(organizations.id, organizationId))
			.limit(1);
		const rawTaxationSystem = readTaxationSystemFromFlags(orgRow?.workspaceFeatureFlags);
		if (typeof rawTaxationSystem !== "string" || rawTaxationSystem.trim().length === 0) {
			familyRefundLogger.warn(
				{ organizationId },
				"Organization taxationSystem not configured; falling back to usn_income for family refund receipt",
			);
		}
		const taxationSystem = normalizeTaxationSystem(
			typeof rawTaxationSystem === "string" ? rawTaxationSystem : undefined,
		);

		const ffdRefundPayload = FiscalReceiptFactory.buildFfd12Receipt({
			patientId: targetPatientId,
			documentId: familyGroupId,
			clientMutationId: `${clientMutationId.trim()}:return`,
			customerContact,
			cashierFullName: "Кассир-администратор",
			operationType: "income_return",
			taxationSystem,
			cashKopecks: method === "cash" ? refundKopecks : 0,
			electronicCardKopecks: method !== "cash" ? refundKopecks : 0,
			sbpKopecks: 0,
			totalKopecks: refundKopecks,
			items: [
				{
					name: reasonText?.trim() || "Возврат неиспользованного семейного депозита",
					priceKopecks: refundKopecks,
					quantity: 1,
					amountKopecks: refundKopecks,
					subject: "payment",
					method: "advance",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		});
		await tx.insert(fiscalReceiptQueue).values({
			organizationId,
			paymentId: payment.id,
			receiptType: "income_return",
			status: "pending_print",
			payloadJson: {
				...ffdRefundPayload,
				clientMutationId: `${clientMutationId.trim()}:return`,
				documentId: familyGroupId,
				method,
				reasonText: reasonText?.trim() || "Возврат неиспользованного семейного депозита",
			},
			retryCount: 0,
		});

		onTenantTxCommit(() => {
			wsBroker.broadcastToOrganization(organizationId, { type: "FAMILY_BALANCE_UPDATED", payload: { organizationId, familyGroupId, balance: newBalanceStr } });
			wsBroker.broadcastToOrganization(organizationId, { type: "PAYMENT_CREATED", payload: serializeBigIntsForJson(payment) });
		});

		return {
			success: true,
			payment,
			previousBalanceRub: kopecksToRubles(currentBalanceKop),
			newBalanceRub: kopecksToRubles(newBalanceKop),
			refundedRub: kopecksToRubles(refundKopecks),
			previousBalanceKopecks: currentBalanceKop,
			newBalanceKopecks: newBalanceKop,
			refundedKopecks: refundKopecks,
			duplicate: false,
			cashOperation: cashOp,
		};
	});
}
