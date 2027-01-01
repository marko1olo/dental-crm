/**
 * balanceModules/advanceDebitOp.ts — Transactional Personal Advance & Family Wallet Debit Operation.
 */

import {
	kopecksToNumericString,
	kopecksToRubles,
} from "@dental/shared";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import { requireSafeKopecksNumber, toSafeKopecksNumber } from "../../../core/safeJson.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	advanceDepositTaggings,
	familyGroups,
	fiscalReceiptQueue,
	patientInvoices,
	patients,
	payments,
} from "../../../db/schema.js";
import { FamilyWalletError, resolveFamilyBalanceKopecks } from "../../../services/familyWallet/familyWalletTypes.js";
import { verifyFamilySpendAuthorization } from "../../../services/familyWallet/modules/familySpendAuthorization.js";
import { FiscalReceiptFactory } from "../../../services/kkt/FiscalReceiptFactory.js";
import { resolveEffectiveCashierFullName } from "../../../services/kkt/resolveCashierFullName.js";
import { assertAccountingPeriodOpen } from "../../../services/finance/accountingPeriodsService.js";
import { resolveAcquiringFiscalTaxationInTx } from "../../sberbankRoutes/fiscalTaxation.js";
import { reconcileInvoiceBalanceInDb } from "../../billingRoutes/invoiceBalanceReconciler.js";
import { getDetailedPatientBalance } from "./balanceQueryService.js";
import { type DebitAdvanceParams, PatientBalanceError } from "./types.js";

export async function debitAdvanceOp(tx: TenantDb, params: DebitAdvanceParams) {
	const {
		organizationId,
		patientId,
		amountKopecks,
		idempotencyKey,
		visitId,
		invoiceId,
		allowFamilyFallback,
		notes,
	} = params;

	if (!Number.isInteger(amountKopecks) || amountKopecks <= 0) {
		throw new PatientBalanceError(
			"ValidationError",
			"Сумма списания аванса должна быть строго больше нуля.",
			400,
		);
	}

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtext(${organizationId} || ':patient_balance:' || ${idempotencyKey}))`,
	);

	const [existingPayment] = await tx
		.select()
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.clientMutationId, idempotencyKey),
			),
		)
		.limit(1);

	if (existingPayment) {
		return {
			success: true,
			payment: existingPayment,
			isDuplicate: true,
		};
	}

	const balance = await getDetailedPatientBalance(tx, organizationId, patientId);
	if (!balance) {
		throw new PatientBalanceError("PatientNotFound", "Пациент не найден.", 404);
	}

	if (invoiceId) {
		const [lockedInvoice] = await tx
			.select()
			.from(patientInvoices)
			.where(
				and(
					eq(patientInvoices.id, invoiceId),
					eq(patientInvoices.organizationId, organizationId),
				),
			)
			.orderBy(asc(patientInvoices.id))
			.for("update")
			.limit(1);
		if (!lockedInvoice) {
			throw new PatientBalanceError("InvoiceNotFound", "Счёт на оплату не найден.", 404);
		}
		if (
			lockedInvoice.status === "paid" ||
			lockedInvoice.status === "refunded" ||
			lockedInvoice.status === "voided" ||
			lockedInvoice.status === "cancelled"
		) {
			throw new PatientBalanceError(
				"InvoiceAlreadyPaid",
				"Счёт уже оплачен или закрыт.",
				409,
			);
		}
		if (lockedInvoice.patientId && lockedInvoice.patientId !== patientId) {
			const allowedFamilyId = balance.familyWallet.familyGroupId;
			if (!allowedFamilyId) {
				throw new PatientBalanceError(
					"InvoiceNotFound",
					"Счёт не принадлежит данному пациенту.",
					404,
				);
			}
			const [invPatient] = await tx
				.select({ familyGroupId: patients.familyGroupId })
				.from(patients)
				.where(
					and(
						eq(patients.id, lockedInvoice.patientId),
						eq(patients.organizationId, organizationId),
					),
				)
				.limit(1);
			if (!invPatient || invPatient.familyGroupId !== allowedFamilyId) {
				throw new PatientBalanceError(
					"InvoiceNotFound",
					"Счёт не принадлежит пациенту или его семье.",
					404,
				);
			}
		}
	}

	let remainingNeededKop = amountKopecks;
	let personalDebitedKop = 0;
	let familyDebitedKop = 0;

	// 1. Списание из личного аванса advanceDepositTaggings под блокировкой ORDER BY id ASC FOR UPDATE
	const lockedAdvanceRows = await tx
		.select()
		.from(advanceDepositTaggings)
		.where(
			and(
				eq(advanceDepositTaggings.organizationId, organizationId),
				eq(advanceDepositTaggings.patientId, patientId),
				inArray(advanceDepositTaggings.allocationStatus, ["pinned", "unallocated"]),
				ne(advanceDepositTaggings.taggedTargetType, "family_wallet_refund"),
			),
		)
		.orderBy(asc(advanceDepositTaggings.id))
		.for("update");

	// FIFO-сортировка в памяти после детерминированной блокировки по id ASC (0 deadlock 40P01)
	const advanceRows = [...lockedAdvanceRows].sort((a, b) => {
		const diff = (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0);
		return diff !== 0 ? diff : a.id.localeCompare(b.id);
	});

	const lockedPersonalKop = advanceRows.reduce((acc, row) => {
		const kop = requireSafeKopecksNumber(
			row.depositAmountKopecks,
			"advanceDepositTaggings.depositAmountKopecks",
		);
		return acc + Math.max(0, kop);
	}, 0);

	if (!allowFamilyFallback && lockedPersonalKop < amountKopecks) {
		throw new PatientBalanceError(
			"InsufficientPersonalAdvance",
			`Недостаточно личного аванса для зачета. Доступно лично: ${kopecksToRubles(lockedPersonalKop)} ₽, требуется: ${kopecksToRubles(amountKopecks)} ₽.`,
			400,
		);
	}

	if (lockedPersonalKop > 0) {
		const canDebitPersonal = Math.min(lockedPersonalKop, remainingNeededKop);
		personalDebitedKop = canDebitPersonal;
		remainingNeededKop -= canDebitPersonal;

		let debitAcc = canDebitPersonal;
		for (const row of advanceRows) {
			if (debitAcc <= 0) break;
			const rowKop = requireSafeKopecksNumber(
				row.depositAmountKopecks,
				"advanceDepositTaggings.depositAmountKopecks",
			);
			if (rowKop <= 0) continue;
			if (rowKop <= debitAcc) {
				await tx
					.update(advanceDepositTaggings)
					.set({
						allocationStatus: "spent",
						depositAmountKopecks: 0n,
					})
					.where(
						and(
							eq(advanceDepositTaggings.id, row.id),
							eq(advanceDepositTaggings.organizationId, organizationId),
						),
					);
				debitAcc -= rowKop;
			} else {
				const remainingRowKop = rowKop - debitAcc;
				await tx
					.update(advanceDepositTaggings)
					.set({
						depositAmountKopecks: BigInt(remainingRowKop),
					})
					.where(
						and(
							eq(advanceDepositTaggings.id, row.id),
							eq(advanceDepositTaggings.organizationId, organizationId),
						),
					);
				debitAcc = 0;
			}
		}
	}

	// 2. Если личного аванса не хватило, списываем из семейного кошелька через канонический шлюз BOLA/лимитов
	if (remainingNeededKop > 0) {
		if (!allowFamilyFallback) {
			throw new PatientBalanceError(
				"InsufficientPersonalAdvance",
				`Недостаточно личного аванса для зачета. Доступно лично: ${balance.personalAdvanceRub} ₽, требуется: ${kopecksToRubles(amountKopecks)} ₽.`,
				400,
			);
		}

		const targetFamilyGroupId = balance.familyWallet.familyGroupId;
		if (!targetFamilyGroupId) {
			throw new PatientBalanceError(
				"FamilyGroupNotFound",
				"Семейный кошелек для пациента не найден.",
				403,
			);
		}

		const [family] = await tx
			.select()
			.from(familyGroups)
			.where(
				and(
					eq(familyGroups.id, targetFamilyGroupId),
					eq(familyGroups.organizationId, organizationId),
				),
			)
			.orderBy(asc(familyGroups.id))
			.for("update")
			.limit(1);

		if (!family) {
			throw new PatientBalanceError("FamilyGroupNotFound", "Семейная группа не найдена.", 404);
		}

		try {
			await verifyFamilySpendAuthorization({
				tx,
				organizationId,
				family,
				patientId,
				debitKopecks: remainingNeededKop,
			});
		} catch (err: unknown) {
			if (err instanceof FamilyWalletError) {
				throw new PatientBalanceError(err.code, err.message, err.statusCode);
			}
			throw err;
		}

		familyDebitedKop = remainingNeededKop;
		const lockedFamilyGroupId = family.id;

		const currentFamilyBalKopBig = resolveFamilyBalanceKopecks(family);
		const currentFamilyBalKop = toSafeKopecksNumber(currentFamilyBalKopBig);
		const newFamilyBalKopBig = currentFamilyBalKopBig - BigInt(familyDebitedKop);
		if (newFamilyBalKopBig < 0n) {
			throw new PatientBalanceError(
				"InsufficientFamilyBalance",
				`Недостаточно средств на семейном кошельке (доступно ${kopecksToRubles(currentFamilyBalKop)} ₽, требуется ${kopecksToRubles(familyDebitedKop)} ₽).`,
				402,
			);
		}
		const [updatedFamily] = await tx
			.update(familyGroups)
			.set({
				balance: kopecksToNumericString(newFamilyBalKopBig),
				balanceKopecks: newFamilyBalKopBig,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(familyGroups.id, lockedFamilyGroupId),
					eq(familyGroups.organizationId, organizationId),
				),
			)
			.returning({ id: familyGroups.id, balanceKopecks: familyGroups.balanceKopecks });
		if (!updatedFamily || updatedFamily.balanceKopecks < 0n) {
			throw new PatientBalanceError(
				"InsufficientFamilyBalance",
				"Недостаточно средств на семейном кошельке.",
				402,
			);
		}
	}

	const isPersonalAdvanceOnly = familyDebitedKop === 0 && personalDebitedKop > 0;
	const debitMethod = isPersonalAdvanceOnly ? ("other" as const) : ("family_wallet" as const);
	const debitSource =
		familyDebitedKop > 0 && personalDebitedKop > 0
			? "mixed_advance"
			: familyDebitedKop > 0
				? "family_wallet"
				: "personal_advance";
	const totalAmountRub = kopecksToRubles(amountKopecks);
	const now = new Date();
	await assertAccountingPeriodOpen(tx, organizationId, now);
	const defaultNote =
		debitSource === "family_wallet"
			? "Зачет средств семейного депозита"
			: debitSource === "mixed_advance"
				? "Зачет личного аванса и семейного депозита"
				: "Зачет ранее внесенного личного аванса (депозит)";
	const operationNote = notes?.trim() || defaultNote;

	const [payment] = await tx
		.insert(payments)
		.values({
			organizationId,
			patientId,
			visitId: visitId ?? null,
			documentId: invoiceId ?? null,
			invoiceId: invoiceId ?? null,
			amountKopecks: BigInt(amountKopecks),
			method: debitMethod,
			status: "paid",
			clientMutationId: idempotencyKey,
			fiscalReceipt: isPersonalAdvanceOnly
				? {
						operationType: "income" as const,
						calculationMethod: "advance_offset" as const,
						calculationSubject: "payment" as const,
						advancePaymentRub: totalAmountRub,
						advanceOffsetKopecks: amountKopecks,
						depositKopecks: amountKopecks,
						isPersonalAdvanceOffset: true,
					}
				: {
						operationType: "income" as const,
						calculationMethod: "full_payment" as const,
						calculationSubject: "payment" as const,
						advancePaymentRub: totalAmountRub,
						advanceOffsetKopecks: amountKopecks,
						depositKopecks: amountKopecks,
						isFamilyWallet: true,
					},
			note: operationNote,
			paidAt: now,
		})
		.returning();

	if (!payment) {
		throw new Error("Не удалось создать платёж зачёта аванса.");
	}

	if (invoiceId) {
		await reconcileInvoiceBalanceInDb(tx, organizationId, invoiceId);
	}

	const taxation = await resolveAcquiringFiscalTaxationInTx(tx, organizationId, null);
	const cashierFullName = await resolveEffectiveCashierFullName(tx, organizationId);
	const debitFfdPayload = FiscalReceiptFactory.buildFfd12Receipt({
		patientId,
		operationType: "income",
		taxationSystem: taxation.taxationSystem,
		cashierFullName,
		customerContact: "",
		customerName: balance.patientFullName,
		totalKopecks: amountKopecks,
		cashKopecks: 0,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: amountKopecks,
		items: [
			{
				name: operationNote || "Зачёт аванса при окончательном расчёте",
				priceKopecks: amountKopecks,
				quantity: 1,
				amountKopecks,
				subject: "service",
				method: "full_payment",
				vatRate: taxation.vatRate,
				measure: "piece",
			},
		],
	});

	await tx.insert(fiscalReceiptQueue).values({
		organizationId,
		paymentId: payment.id,
		visitId: visitId ?? null,
		clientMutationId: idempotencyKey,
		receiptType: "income",
		status: "pending_print",
		payloadJson: {
			...debitFfdPayload,
			clientMutationId: idempotencyKey,
			method: debitMethod,
			debitSource,
			patientId,
			patientName: balance.patientFullName,
			note: operationNote,
			personalDebitedRub: kopecksToRubles(personalDebitedKop),
			familyDebitedRub: kopecksToRubles(familyDebitedKop),
		},
		retryCount: 0,
	});

	return {
		success: true,
		payment,
		personalDebitedKopecks: personalDebitedKop,
		familyDebitedKopecks: familyDebitedKop,
		totalDebitedKopecks: amountKopecks,
		isDuplicate: false,
	};
}
