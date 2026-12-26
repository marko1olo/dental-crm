import crypto from "node:crypto";
import {
	type AddCorporateContractMemberInput,
	type CreateCorporateContractInput,
	formatShortEntityCode,
	type GenerateCorporateMonthlyActInput,
	resolveValidIanaTimeZone,
	type SettleCorporateCopayInput,
	shiftCalendarDay,
	todayDateKeyInTimeZone,
	wallClockToUtcInTimeZone,
} from "@dental/shared";
import { and, asc, desc, eq, gte, ilike, inArray, lt } from "drizzle-orm";
import type { TenantDb } from "../../db/rls.js";
import {
	cashBoxes,
	cashOperations,
	corporateContractMembers,
	corporateServiceContracts,
	fiscalReceiptQueue,
	patients,
	payments,
} from "../../db/schema.js";
import { toBigIntKopecks, toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { clinicTimeZone } from "../reports/managerReports/timezone.js";

export class CorporateContractDomainError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;

	constructor(statusCode: number, errorCode: string, message: string) {
		super(message);
		this.name = "CorporateContractDomainError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
	}
}

export async function listCorporateContractsInTx(
	tx: TenantDb,
	organizationId: string,
) {
	const contracts = await tx
		.select()
		.from(corporateServiceContracts)
		.where(eq(corporateServiceContracts.organizationId, organizationId))
		.orderBy(desc(corporateServiceContracts.createdAt));

	const members = await tx
		.select({
			id: corporateContractMembers.id,
			contractId: corporateContractMembers.contractId,
			patientId: corporateContractMembers.patientId,
			patientFullName: patients.fullName,
			personalLimitKopecks: corporateContractMembers.personalLimitKopecks,
			spentKopecks: corporateContractMembers.spentKopecks,
			isActive: corporateContractMembers.isActive,
		})
		.from(corporateContractMembers)
		.leftJoin(
			patients,
			and(eq(patients.id, corporateContractMembers.patientId), eq(patients.organizationId, organizationId)),
		)
		.where(eq(corporateContractMembers.organizationId, organizationId))
		.orderBy(asc(corporateContractMembers.createdAt));

	return contracts.map((contract) => ({
		...contract,
		members: members.filter((m) => m.contractId === contract.id),
	}));
}

export async function createCorporateContractInTx(
	tx: TenantDb,
	organizationId: string,
	input: CreateCorporateContractInput,
) {
	if (input.validTo < input.validFrom) {
		throw new CorporateContractDomainError(
			400,
			"InvalidContractValidityWindow",
			"Дата окончания корпоративного договора не может быть раньше даты начала.",
		);
	}

	const [created] = await tx
		.insert(corporateServiceContracts)
		.values({
			organizationId,
			companyName: input.companyName,
			companyInn: input.companyInn ?? null,
			depositBalanceKopecks: toBigIntKopecks(input.depositBalanceKopecks),
			defaultEmployeeLimitKopecks:
				input.defaultEmployeeLimitKopecks != null
					? toBigIntKopecks(input.defaultEmployeeLimitKopecks)
					: null,
			defaultCopayCompanyBps: input.defaultCopayCompanyBps,
			validFrom: input.validFrom,
			validTo: input.validTo,
			isActive: input.isActive,
		})
		.returning();

	if (!created) {
		throw new Error("Не удалось создать корпоративный договор");
	}

	if (input.members && input.members.length > 0) {
		const uniqueMemberPatientIds = [...new Set(input.members.map((m) => m.patientId))];
		const ownedPatients = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					inArray(patients.id, uniqueMemberPatientIds),
				),
			);
		if (ownedPatients.length !== uniqueMemberPatientIds.length) {
			throw new CorporateContractDomainError(
				404,
				"PatientNotFound",
				"Один или несколько пациентов из списка участников не найдены в вашей клинике.",
			);
		}
	}

	const addedMembers =
		input.members && input.members.length > 0
			? await tx
					.insert(corporateContractMembers)
					.values(
						input.members.map((m) => ({
							organizationId,
							contractId: created.id,
							patientId: m.patientId,
							personalLimitKopecks:
								m.personalLimitKopecks != null
									? toBigIntKopecks(m.personalLimitKopecks)
									: null,
							spentKopecks: 0n,
							isActive: m.isActive,
						})),
					)
					.returning()
			: [];

	return {
		contract: created,
		members: addedMembers,
	};
}

export async function addCorporateContractMemberInTx(
	tx: TenantDb,
	organizationId: string,
	contractId: string,
	input: AddCorporateContractMemberInput,
) {
	const [contract] = await tx
		.select({ id: corporateServiceContracts.id })
		.from(corporateServiceContracts)
		.where(
			and(
				eq(corporateServiceContracts.id, contractId),
				eq(corporateServiceContracts.organizationId, organizationId),
			),
		)
		.limit(1);

	if (!contract) {
		throw new CorporateContractDomainError(
			404,
			"CorporateContractNotFound",
			"Корпоративный договор не найден.",
		);
	}

	const [patient] = await tx
		.select({ id: patients.id })
		.from(patients)
		.where(and(eq(patients.id, input.patientId), eq(patients.organizationId, organizationId)))
		.limit(1);

	if (!patient) {
		throw new CorporateContractDomainError(
			404,
			"PatientNotFound",
			"Пациент не найден в вашей клинике.",
		);
	}

	const [member] = await tx
		.insert(corporateContractMembers)
		.values({
			organizationId,
			contractId,
			patientId: input.patientId,
			personalLimitKopecks:
				input.personalLimitKopecks != null
					? toBigIntKopecks(input.personalLimitKopecks)
					: null,
			spentKopecks: 0n,
			isActive: input.isActive,
		})
		.onConflictDoUpdate({
			target: [
				corporateContractMembers.organizationId,
				corporateContractMembers.contractId,
				corporateContractMembers.patientId,
			],
			set: {
				personalLimitKopecks:
					input.personalLimitKopecks != null
						? toBigIntKopecks(input.personalLimitKopecks)
						: null,
				isActive: input.isActive,
				updatedAt: new Date(),
			},
		})
		.returning();

	return member;
}

export interface CorporateCopaySettlementResult {
	contractId: string;
	patientId: string;
	totalAmountKopecks: number;
	companyCopayBps: number;
	companyShareKopecks: number;
	employeeShareKopecks: number;
	remainingDepositKopecks: number;
	memberSpentKopecks: number;
	companyPaymentId: string | null;
	employeePaymentId: string | null;
	fiscalReceiptQueueId: string | null;
	fiscalizedAmountKopecks: number;
}

/**
 * Проводит сплит корпоративной сооплаты в строгой транзакции с блокировкой `ORDER BY id ASC FOR UPDATE`:
 * - Доля компании (например 70%) списывается с `deposit_balance_kopecks` и закрывается безналичным B2B-платежом БЕЗ фискального чека и БЕЗ ящика `"main"`.
 * - Доля сотрудника (например 30%) ставится в очередь фискализации (`fiscal_receipt_queue`) строго на сумму физлица.
 */
export async function settleCorporateCopayInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		contractId: string;
		operatorUserId: string | null;
		input: SettleCorporateCopayInput;
	},
): Promise<CorporateCopaySettlementResult> {
	const { organizationId, contractId, input } = params;

	// Детерминированный порядок блокировки: сначала контракт, затем участник (`ORDER BY id ASC FOR UPDATE`)
	const lockedContracts = await tx
		.select()
		.from(corporateServiceContracts)
		.where(
			and(
				eq(corporateServiceContracts.id, contractId),
				eq(corporateServiceContracts.organizationId, organizationId),
			),
		)
		.orderBy(asc(corporateServiceContracts.id))
		.for("update");

	const contract = lockedContracts[0];
	if (!contract) {
		throw new CorporateContractDomainError(
			404,
			"CorporateContractNotFound",
			"Корпоративный договор не найден.",
		);
	}
	if (!contract.isActive) {
		throw new CorporateContractDomainError(
			409,
			"CorporateContractInactive",
			"Корпоративный договор неактивен.",
		);
	}

	const zone = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, tx),
	);
	const today = todayDateKeyInTimeZone(zone);
	if (today < contract.validFrom || today > contract.validTo) {
		throw new CorporateContractDomainError(
			409,
			"CorporateContractExpired",
			"Срок действия корпоративного договора истёк или ещё не начался.",
		);
	}

	const lockedMembers = await tx
		.select()
		.from(corporateContractMembers)
		.where(
			and(
				eq(corporateContractMembers.organizationId, organizationId),
				eq(corporateContractMembers.contractId, contractId),
				eq(corporateContractMembers.patientId, input.patientId),
			),
		)
		.orderBy(asc(corporateContractMembers.id))
		.for("update");

	const member = lockedMembers[0];
	if (!member || !member.isActive) {
		throw new CorporateContractDomainError(
			404,
			"CorporateMemberNotFound",
			"Пациент не включён в активный список сотрудников по договору.",
		);
	}

	const companyCopayBps =
		input.companyCopayBpsOverride ?? contract.defaultCopayCompanyBps;
	const totalAmountKopBig = toBigIntKopecks(input.totalAmountKopecks);
	const companyShareKopBig =
		(totalAmountKopBig * BigInt(companyCopayBps) + 5_000n) / 10_000n;
	const employeeShareKopBig = totalAmountKopBig - companyShareKopBig;
	const companyShareKopecks = toSafeKopecksNumber(companyShareKopBig);
	const employeeShareKopecks = toSafeKopecksNumber(employeeShareKopBig);

	if (companyShareKopBig > contract.depositBalanceKopecks) {
		throw new CorporateContractDomainError(
			409,
			"CorporateDepositInsufficient",
			"Недостаточно средств на депозите корпоративного договора.",
		);
	}

	const effectiveLimit =
		member.personalLimitKopecks ?? contract.defaultEmployeeLimitKopecks;
	if (
		effectiveLimit !== null &&
		effectiveLimit !== undefined &&
		member.spentKopecks + companyShareKopBig > effectiveLimit
	) {
		throw new CorporateContractDomainError(
			409,
			"CorporateEmployeeLimitExceeded",
			"Превышен персональный лимит сотрудника по корпоративному договору.",
		);
	}

	const nextDepositBig = contract.depositBalanceKopecks - companyShareKopBig;
	const nextMemberSpentBig = member.spentKopecks + companyShareKopBig;
	const nextDeposit = toSafeKopecksNumber(nextDepositBig);
	const nextMemberSpent = toSafeKopecksNumber(nextMemberSpentBig);
	const now = new Date();

	await tx
		.update(corporateServiceContracts)
		.set({
			depositBalanceKopecks: nextDepositBig,
			updatedAt: now,
		})
		.where(eq(corporateServiceContracts.id, contract.id));

	await tx
		.update(corporateContractMembers)
		.set({
			spentKopecks: nextMemberSpentBig,
			updatedAt: now,
		})
		.where(eq(corporateContractMembers.id, member.id));

	let companyPaymentId: string | null = null;
	if (companyShareKopecks > 0) {
		const [b2bPayment] = await tx
			.insert(payments)
			.values({
				organizationId,
				clinicId: input.clinicId ?? null,
				patientId: input.patientId,
				visitId: input.visitId ?? null,
				amountKopecks: BigInt(companyShareKopecks),
				method: "bank_transfer",
				status: "paid",
				paidAt: now,
				payerFullName: contract.companyName,
				payerInn: contract.companyInn,
				note: `corporate_b2b_contract:${contract.id}${input.note ? ` | ${input.note}` : ""}`,
			})
			.returning({ id: payments.id });
		companyPaymentId = b2bPayment?.id ?? null;
	}

	let employeePaymentId: string | null = null;
	let fiscalReceiptQueueId: string | null = null;

	if (employeeShareKopecks > 0) {
		const mappedMethod =
			input.employeePaymentMethod === "sbp"
				? "online"
				: input.employeePaymentMethod;
		const [empPayment] = await tx
			.insert(payments)
			.values({
				organizationId,
				clinicId: input.clinicId ?? null,
				patientId: input.patientId,
				visitId: input.visitId ?? null,
				amountKopecks: BigInt(employeeShareKopecks),
				method: mappedMethod,
				status: "paid",
				paidAt: now,
				note: `corporate_copay_employee:${contract.id}${input.note ? ` | ${input.note}` : ""}`,
			})
			.returning({ id: payments.id });

		employeePaymentId = empPayment?.id ?? null;

		const [queuedReceipt] = await tx
			.insert(fiscalReceiptQueue)
			.values({
				organizationId,
				paymentId: employeePaymentId,
				visitId: input.visitId ?? null,
				clientMutationId: `corp-copay-54fz-${crypto.randomUUID()}`,
				receiptType: "income",
				status: "pending_print",
				payloadJson: {
					amountKopecks: employeeShareKopecks,
					paymentMethod: input.employeePaymentMethod,
					corporateContractId: contract.id,
					b2bExcludedShareKopecks: companyShareKopecks,
				},
			})
			.returning({ id: fiscalReceiptQueue.id });

		fiscalReceiptQueueId = queuedReceipt?.id ?? null;

		if (input.employeePaymentMethod === "cash") {
			const [mainBox] = await tx
				.select()
				.from(cashBoxes)
				.where(
					and(
						eq(cashBoxes.organizationId, organizationId),
						eq(cashBoxes.type, "main"),
					),
				)
				.orderBy(asc(cashBoxes.id))
				.for("update")
				.limit(1);

			if (mainBox) {
				const before = BigInt(mainBox.balanceKopecks ?? 0n);
				const empShareBig = BigInt(employeeShareKopecks);
				const after = before + empShareBig;
				await tx
					.update(cashBoxes)
					.set({ balanceKopecks: after, updatedAt: now })
					.where(eq(cashBoxes.id, mainBox.id));
				await tx.insert(cashOperations).values({
					organizationId,
					clinicId: input.clinicId ?? null,
					cashBoxId: mainBox.id,
					operationType: "income",
					amountKopecks: empShareBig,
					balanceBeforeKopecks: before,
					balanceAfterKopecks: after,
					reasonText: `Сооплата сотрудника по корпоративному договору ${contract.companyName}`,
					operatorId: params.operatorUserId,
					patientId: input.patientId,
					metadata: {
						corporateContractId: contract.id,
						companyShareExcludedKopecks: companyShareKopecks,
					},
				});
			}
		}
	}

	return {
		contractId: contract.id,
		patientId: input.patientId,
		totalAmountKopecks: input.totalAmountKopecks,
		companyCopayBps,
		companyShareKopecks,
		employeeShareKopecks,
		remainingDepositKopecks: nextDeposit,
		memberSpentKopecks: nextMemberSpent,
		companyPaymentId,
		employeePaymentId,
		fiscalReceiptQueueId,
		fiscalizedAmountKopecks: employeeShareKopecks,
	};
}

export async function generateCorporateMonthlyActInTx(
	tx: TenantDb,
	organizationId: string,
	contractId: string,
	input: GenerateCorporateMonthlyActInput,
) {
	if (input.periodEnd < input.periodStart) {
		throw new CorporateContractDomainError(
			400,
			"InvalidActPeriod",
			"Дата окончания периода акта не может быть раньше даты начала.",
		);
	}

	const [contract] = await tx
		.select()
		.from(corporateServiceContracts)
		.where(
			and(
				eq(corporateServiceContracts.id, contractId),
				eq(corporateServiceContracts.organizationId, organizationId),
			),
		)
		.limit(1);

	if (!contract) {
		throw new CorporateContractDomainError(
			404,
			"CorporateContractNotFound",
			"Корпоративный договор не найден.",
		);
	}

	const zone = resolveValidIanaTimeZone(
		await clinicTimeZone(organizationId, tx),
	);
	const periodStartTs =
		wallClockToUtcInTimeZone(input.periodStart, 0, 0, zone) ??
		new Date(`${input.periodStart}T00:00:00.000Z`);
	const periodEndExclusiveTs =
		wallClockToUtcInTimeZone(shiftCalendarDay(input.periodEnd, 1), 0, 0, zone) ??
		new Date(`${input.periodEnd}T23:59:59.999Z`);
	const b2bMarker = `corporate_b2b_contract:${contract.id}%`;

	const b2bPayments = await tx
		.select({
			id: payments.id,
			patientId: payments.patientId,
			patientFullName: patients.fullName,
			visitId: payments.visitId,
			amountKopecks: payments.amountKopecks,
			paidAt: payments.paidAt,
			note: payments.note,
		})
		.from(payments)
		.leftJoin(
			patients,
			and(eq(patients.id, payments.patientId), eq(patients.organizationId, organizationId)),
		)
		.where(
			and(
				eq(payments.organizationId, organizationId),
				eq(payments.method, "bank_transfer"),
				eq(payments.status, "paid"),
				ilike(payments.note, b2bMarker),
				gte(payments.paidAt, periodStartTs),
				lt(payments.paidAt, periodEndExclusiveTs),
			),
		)
		.orderBy(asc(payments.paidAt));

	const totalB2bCoveredKopecksBig = b2bPayments.reduce(
		(acc, p) => acc + p.amountKopecks,
		0n,
	);
	const totalB2bCoveredKopecks = toSafeKopecksNumber(totalB2bCoveredKopecksBig);

	return {
		actNumber: `ACT-B2B-${input.periodStart.replace(/-/g, "")}-${formatShortEntityCode(contract.id, 8)}`,
		contractId: contract.id,
		companyName: contract.companyName,
		companyInn: contract.companyInn,
		periodStart: input.periodStart,
		periodEnd: input.periodEnd,
		settlementChannel: "cashless_b2b_act" as const,
		excludedFromCashDrawerMain: true,
		excludedFrom54Fz: true,
		operationsCount: b2bPayments.length,
		totalB2bCoveredKopecks,
		depositRemainingKopecks: toSafeKopecksNumber(contract.depositBalanceKopecks),
		lineItems: b2bPayments.map((p) => ({
			paymentId: p.id,
			patientId: p.patientId,
			patientFullName: p.patientFullName ?? "Сотрудник",
			visitId: p.visitId,
			amountKopecks: toSafeKopecksNumber(p.amountKopecks),
			paidAt: p.paidAt.toISOString(),
		})),
	};
}
