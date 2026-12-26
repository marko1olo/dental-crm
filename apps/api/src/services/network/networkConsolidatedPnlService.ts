import {
	classifyPaymentFlowRecord,
	type NetworkBranchPnlBreakdown,
	type NetworkConsolidatedPnlQuery,
	type NetworkConsolidatedPnlResponse,
} from "@dental/shared";
import { and, asc, eq, gte, inArray, lte, ne, notInArray, sql } from "drizzle-orm";
import {
	findIssuedRefundDocumentPaymentIds,
	findPairedRefundOriginalPaymentIds,
} from "../../db/paymentRefundSql.js";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	cashOperations,
	chairs,
	clinics,
	interBranchClearingEntries,
	inventoryTransactions,
	labOrders,
	organizations,
	payments,
	warehouses,
} from "../../db/schema.js";
import {
	isNotSandboxAppointmentSql,
	isNotSandboxCashOperationSql,
	isNotSandboxInventoryTransactionSql,
	isNotSandboxLabOrderSql,
	isNotSandboxPaymentSql,
} from "../finance/trainingSandboxIsolation.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import {
	computeShareBps,
	NetworkDomainError,
	parseUuidCsv,
	resolveClinicLegalInnInTx,
	resolvePeriodWindowInZone,
	resolveSafeTimeZone,
	toExactIntKopecks,
} from "./networkHelpers.js";

interface BranchMutableAccumulator {
	clinicId: string;
	clinicName: string;
	timezone: string;
	legalInn: string | null;
	fromDate: Date;
	toDate: Date;
	periodStartDate: string;
	periodEndDate: string;
	grossInflowKopecks: number;
	refundTotalKopecks: number;
	operatingExpensesKopecks: number;
	materialsCostKopecks: number;
	labCostKopecks: number;
	clearingInflowKopecks: number;
	clearingOutflowKopecks: number;
	royaltyAccrualKopecks: number;
	activeChairsCount: number;
	occupiedMinutes: number;
}

function isOriginalRefundedInPlace(p: {
	status: string;
	amountKopecks: number;
	fiscalReceipt: unknown;
}): boolean {
	return (
		p.status === "refunded" &&
		p.fiscalReceipt !== null &&
		typeof p.fiscalReceipt === "object" &&
		Reflect.get(p.fiscalReceipt, "refundedInPlace") === true &&
		Reflect.get(p.fiscalReceipt, "operationType") !== "income_return" &&
		p.amountKopecks > 0
	);
}

function extractExpenseDateIso(
	metadata: unknown,
	createdAt: Date,
	branchTz: string,
): string {
	if (metadata !== null && typeof metadata === "object") {
		const rawExpenseDate = Reflect.get(metadata, "expenseDate");
		if (
			typeof rawExpenseDate === "string" &&
			/^\d{4}-\d{2}-\d{2}$/.test(rawExpenseDate.trim())
		) {
			return rawExpenseDate.trim();
		}
	}
	return new Intl.DateTimeFormat("en-CA", {
		timeZone: branchTz,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
	}).format(createdAt);
}

export async function getNetworkConsolidatedPnlInTx(
	tx: TenantDb,
	params: {
		organizationId: string;
		query: NetworkConsolidatedPnlQuery;
	},
): Promise<NetworkConsolidatedPnlResponse> {
	const [orgRow] = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, params.organizationId))
		.limit(1);

	const requestedClinicIds = parseUuidCsv(params.query.clinicIds);
	const allOrgClinics = await tx
		.select({
			id: clinics.id,
			name: clinics.name,
			timezone: clinics.timezone,
			legalInn: clinics.legalInn,
		})
		.from(clinics)
		.where(eq(clinics.organizationId, params.organizationId))
		.orderBy(asc(clinics.name), asc(clinics.id));

	const selectedClinics =
		requestedClinicIds.length > 0
			? allOrgClinics.filter((c) => requestedClinicIds.includes(c.id))
			: allOrgClinics;

	if (requestedClinicIds.length > 0 && selectedClinics.length !== requestedClinicIds.length) {
		const foundSet = new Set(selectedClinics.map((c) => c.id));
		const missing = requestedClinicIds.find((id) => !foundSet.has(id));
		throw new NetworkDomainError(
			404,
			"ClinicNotFound",
			`Филиал ${missing ?? ""} не найден в организации.`,
		);
	}

	const hqTimezone = resolveSafeTimeZone(
		params.query.hqTimezone ?? selectedClinics[0]?.timezone,
		DEFAULT_CLINIC_TIME_ZONE,
	);
	const hqWindow = resolvePeriodWindowInZone(
		params.query.from,
		params.query.to,
		hqTimezone,
	);

	if (selectedClinics.length === 0) {
		return {
			ok: true,
			organizationId: params.organizationId,
			hqTimezone,
			from: hqWindow.fromDate.toISOString(),
			to: hqWindow.toDate.toISOString(),
			totals: {
				branchCount: 0,
				grossInflowKopecks: 0,
				refundTotalKopecks: 0,
				netRevenueKopecks: 0,
				operatingExpensesKopecks: 0,
				materialsCostKopecks: 0,
				labCostKopecks: 0,
				ebitdaKopecks: 0,
				netInterBranchClearingKopecks: 0,
				royaltyAccrualKopecks: 0,
			},
			branches: [],
		};
	}

	const firstSelectedClinic = selectedClinics[0];
	if (!firstSelectedClinic) {
		throw new NetworkDomainError(400, "NoClinicsSelected", "Не выбран ни один филиал.");
	}
	const primaryClinicId = allOrgClinics[0]?.id ?? firstSelectedClinic.id;
	const branchMap = new Map<string, BranchMutableAccumulator>();
	let unionMinFromMs = Number.POSITIVE_INFINITY;
	let unionMaxToMs = Number.NEGATIVE_INFINITY;

	for (const clinic of selectedClinics) {
		const branchTz = resolveSafeTimeZone(clinic.timezone, hqTimezone);
		const branchWindow = resolvePeriodWindowInZone(
			params.query.from,
			params.query.to,
			branchTz,
		);
		const legalInn = await resolveClinicLegalInnInTx(
			tx,
			params.organizationId,
			clinic.id,
			clinic.legalInn,
			orgRow?.inn,
		);
		if (branchWindow.fromDate.getTime() < unionMinFromMs) {
			unionMinFromMs = branchWindow.fromDate.getTime();
		}
		if (branchWindow.toDate.getTime() > unionMaxToMs) {
			unionMaxToMs = branchWindow.toDate.getTime();
		}
		branchMap.set(clinic.id, {
			clinicId: clinic.id,
			clinicName: clinic.name,
			timezone: branchTz,
			legalInn,
			fromDate: branchWindow.fromDate,
			toDate: branchWindow.toDate,
			periodStartDate: branchWindow.fromCalendarDate,
			periodEndDate: branchWindow.toCalendarDate,
			grossInflowKopecks: 0,
			refundTotalKopecks: 0,
			operatingExpensesKopecks: 0,
			materialsCostKopecks: 0,
			labCostKopecks: 0,
			clearingInflowKopecks: 0,
			clearingOutflowKopecks: 0,
			royaltyAccrualKopecks: 0,
			activeChairsCount: 0,
			occupiedMinutes: 0,
		});
	}

	const unionFrom = new Date(unionMinFromMs);
	const unionTo = new Date(unionMaxToMs);

	// 1. Платежи и возвраты (строго без тренировочной песочницы)
	const periodPayments = await tx
		.select({
			id: payments.id,
			clinicId: payments.clinicId,
			amountKopecks: payments.amountKopecks,
			status: payments.status,
			paidAt: payments.paidAt,
			fiscalReceipt: payments.fiscalReceipt,
		})
		.from(payments)
		.where(
			and(
				eq(payments.organizationId, params.organizationId),
				isNotSandboxPaymentSql(),
				gte(payments.paidAt, unionFrom),
				lte(payments.paidAt, unionTo),
			),
		);

	const positiveRefundedCandidateIds = periodPayments
		.filter(
			(p) =>
				p.status === "refunded" &&
				toExactIntKopecks(p.amountKopecks) > 0 &&
				!(
					p.fiscalReceipt !== null &&
					typeof p.fiscalReceipt === "object" &&
					Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
				),
		)
		.map((p) => p.id);
	const pairedRefundParentIds =
		positiveRefundedCandidateIds.length > 0
			? await findPairedRefundOriginalPaymentIds(tx, params.organizationId, positiveRefundedCandidateIds)
			: new Set<string>();
	const issuedRefundDocPaymentIds =
		positiveRefundedCandidateIds.length > 0
			? await findIssuedRefundDocumentPaymentIds(tx, params.organizationId, positiveRefundedCandidateIds)
			: new Set<string>();

	for (const p of periodPayments) {
		const targetClinicId = p.clinicId ?? primaryClinicId;
		const acc = branchMap.get(targetClinicId);
		if (!acc) continue;
		const paidMs = p.paidAt.getTime();
		if (paidMs < acc.fromDate.getTime() || paidMs > acc.toDate.getTime()) {
			continue;
		}
		const amountKop = toExactIntKopecks(p.amountKopecks);
		const isPositiveRefundedCandidate =
			p.status === "refunded" &&
			amountKop > 0 &&
			!(
				p.fiscalReceipt !== null &&
				typeof p.fiscalReceipt === "object" &&
				Reflect.get(p.fiscalReceipt, "operationType") === "income_return"
			);
		const hasInPlaceFlag = isOriginalRefundedInPlace({
			status: p.status,
			amountKopecks: amountKop,
			fiscalReceipt: p.fiscalReceipt,
		});
		const flow =
			isPositiveRefundedCandidate && pairedRefundParentIds.has(p.id)
				? {
						kind: "payment" as const,
						absKopecks: BigInt(Math.max(0, amountKop)),
					}
				: isPositiveRefundedCandidate &&
					  (hasInPlaceFlag || issuedRefundDocPaymentIds.has(p.id))
					? {
							kind: "ignored" as const,
							absKopecks: 0n,
						}
					: classifyPaymentFlowRecord(
							{ status: p.status, amountKopecks: amountKop, fiscalReceipt: p.fiscalReceipt },
							"flow",
						);
		if (flow.kind === "ignored") continue;
		const absKop = Number(flow.absKopecks);
		if (flow.kind === "refund") {
			acc.refundTotalKopecks += absKop;
		} else {
			acc.grossInflowKopecks += absKop;
		}
	}

	// 2. Кассовые расходы (исключая возвраты, аннулирования, сторно и песочницу)
	const expenseRows = await tx
		.select({
			clinicId: cashOperations.clinicId,
			amountKopecks: cashOperations.amountKopecks,
			metadata: cashOperations.metadata,
			createdAt: cashOperations.createdAt,
		})
		.from(cashOperations)
		.where(
			and(
				eq(cashOperations.organizationId, params.organizationId),
				eq(cashOperations.operationType, "expense"),
				isNotSandboxCashOperationSql(),
				sql`coalesce(${cashOperations.metadata}->>'isRefund', 'false') != 'true'`,
				sql`coalesce(${cashOperations.metadata}->>'isAnnulled', 'false') != 'true'`,
				sql`coalesce(${cashOperations.metadata}->>'isStorno', 'false') != 'true'`,
				sql`${cashOperations.metadata}->>'refundId' IS NULL`,
				sql`coalesce(${cashOperations.metadata}->>'type', '') != 'income_return'`,
				sql`NOT EXISTS (
					SELECT 1 FROM cash_operations AS st
					WHERE st.organization_id = ${params.organizationId}
						AND (st.metadata->>'isStorno') = 'true'
						AND (
							(st.metadata->>'originalCashOperationId') = "cash_operations"."id"::text
							OR (st.metadata->>'annulledCashOperationId') = "cash_operations"."id"::text
						)
				)`,
			),
		);

	for (const op of expenseRows) {
		const targetClinicId = op.clinicId ?? primaryClinicId;
		const acc = branchMap.get(targetClinicId);
		if (!acc) continue;
		const dateIso = extractExpenseDateIso(op.metadata, op.createdAt, acc.timezone);
		if (dateIso < acc.periodStartDate || dateIso > acc.periodEndDate) {
			continue;
		}
		acc.operatingExpensesKopecks += toExactIntKopecks(op.amountKopecks);
	}

	// 3. Расход материалов по складам филиалов
	const warehouseRows = await tx
		.select({ id: warehouses.id, clinicId: warehouses.clinicId })
		.from(warehouses)
		.where(eq(warehouses.organizationId, params.organizationId));
	const warehouseClinicMap = new Map<string, string>();
	for (const w of warehouseRows) {
		warehouseClinicMap.set(w.id, w.clinicId ?? primaryClinicId);
	}

	const materialUsages = await tx
		.select({
			warehouseId: inventoryTransactions.warehouseId,
			qty: inventoryTransactions.qty,
			quantityChanged: inventoryTransactions.quantityChanged,
			unitCostKopecks: inventoryTransactions.unitCostKopecks,
			createdAt: inventoryTransactions.createdAt,
		})
		.from(inventoryTransactions)
		.where(
			and(
				eq(inventoryTransactions.organizationId, params.organizationId),
				inArray(inventoryTransactions.transactionType, ["usage", "write_off"]),
				isNotSandboxInventoryTransactionSql(),
				gte(inventoryTransactions.createdAt, unionFrom),
				lte(inventoryTransactions.createdAt, unionTo),
			),
		);

	for (const txRow of materialUsages) {
		const targetClinicId =
			(txRow.warehouseId ? warehouseClinicMap.get(txRow.warehouseId) : undefined) ??
			primaryClinicId;
		const acc = branchMap.get(targetClinicId);
		if (!acc) continue;
		const txMs = txRow.createdAt.getTime();
		if (txMs < acc.fromDate.getTime() || txMs > acc.toDate.getTime()) {
			continue;
		}
		const parsedQty = Number.parseFloat(String(txRow.qty ?? txRow.quantityChanged ?? "0").replace(",", "."));
		const qtyNum = Number.isFinite(parsedQty) ? Math.abs(parsedQty) : 0;
		const unitKop = toExactIntKopecks(txRow.unitCostKopecks);
		acc.materialsCostKopecks += Math.round(qtyNum * unitKop);
	}

	// 4. Неоплаченные через кассу заказы ЗТЛ (относятся к головному филиалу сети)
	const unpaidLabs = await tx
		.select({
			labCostKopecks: labOrders.labCostKopecks,
			createdAt: labOrders.createdAt,
		})
		.from(labOrders)
		.where(
			and(
				eq(labOrders.organizationId, params.organizationId),
				ne(labOrders.status, "cancelled"),
				eq(labOrders.isWarranty, false),
				isNotSandboxLabOrderSql(),
				sql`${labOrders.paidFromCashOperationId} IS NULL`,
				gte(labOrders.createdAt, unionFrom),
				lte(labOrders.createdAt, unionTo),
			),
		);
	const primaryAcc = branchMap.get(primaryClinicId);
	if (primaryAcc) {
		for (const lab of unpaidLabs) {
			const labMs = lab.createdAt.getTime();
			if (
				labMs >= primaryAcc.fromDate.getTime() &&
				labMs <= primaryAcc.toDate.getTime()
			) {
				primaryAcc.labCostKopecks += toExactIntKopecks(lab.labCostKopecks);
			}
		}
	}

	// 5. Межфилиальный клиринг и роялти
	const clearingRows = await tx
		.select({
			fromClinicId: interBranchClearingEntries.fromClinicId,
			toClinicId: interBranchClearingEntries.toClinicId,
			kind: interBranchClearingEntries.kind,
			amountKopecks: interBranchClearingEntries.amountKopecks,
			createdAt: interBranchClearingEntries.createdAt,
		})
		.from(interBranchClearingEntries)
		.where(
			and(
				eq(interBranchClearingEntries.organizationId, params.organizationId),
				eq(interBranchClearingEntries.status, "posted"),
				gte(interBranchClearingEntries.createdAt, unionFrom),
				lte(interBranchClearingEntries.createdAt, unionTo),
			),
		);

	let totalRoyaltyAccrualKopecks = 0;
	for (const entry of clearingRows) {
		const amountKop = toExactIntKopecks(entry.amountKopecks);
		const entryMs = entry.createdAt.getTime();
		const fromAcc = branchMap.get(entry.fromClinicId);
		const toAcc = branchMap.get(entry.toClinicId);
		if (fromAcc && entryMs >= fromAcc.fromDate.getTime() && entryMs <= fromAcc.toDate.getTime()) {
			fromAcc.clearingOutflowKopecks += amountKop;
			if (entry.kind === "royalty_accrual") {
				fromAcc.royaltyAccrualKopecks += amountKop;
				totalRoyaltyAccrualKopecks += amountKop;
			}
		}
		if (toAcc && entryMs >= toAcc.fromDate.getTime() && entryMs <= toAcc.toDate.getTime()) {
			toAcc.clearingInflowKopecks += amountKop;
		}
	}

	// 6. Загрузка кресел по филиалам (без песочницы)
	const orgChairs = await tx
		.select({ id: chairs.id, clinicId: chairs.clinicId })
		.from(chairs)
		.where(
			and(
				eq(chairs.organizationId, params.organizationId),
				eq(chairs.isActive, true),
			),
		);
	const chairClinicMap = new Map<string, string>();
	for (const chair of orgChairs) {
		chairClinicMap.set(chair.id, chair.clinicId);
		const acc = branchMap.get(chair.clinicId);
		if (acc) {
			acc.activeChairsCount += 1;
		}
	}

	const activeAppts = await tx
		.select({
			chairId: appointments.chairId,
			startsAt: appointments.startsAt,
			endsAt: appointments.endsAt,
		})
		.from(appointments)
		.where(
			and(
				eq(appointments.organizationId, params.organizationId),
				isNotSandboxAppointmentSql(),
				notInArray(appointments.status, ["cancelled", "no_show"]),
				gte(appointments.startsAt, unionFrom),
				lte(appointments.startsAt, unionTo),
			),
		);

	for (const appt of activeAppts) {
		const targetClinicId =
			(appt.chairId ? chairClinicMap.get(appt.chairId) : undefined) ??
			primaryClinicId;
		const acc = branchMap.get(targetClinicId);
		if (!acc) continue;
		const apptStartMs = appt.startsAt.getTime();
		if (apptStartMs < acc.fromDate.getTime() || apptStartMs > acc.toDate.getTime()) {
			continue;
		}
		const durationMin = Math.max(
			0,
			Math.round((appt.endsAt.getTime() - appt.startsAt.getTime()) / 60000),
		);
		acc.occupiedMinutes += durationMin;
	}

	let totalGrossInflowKopecks = 0;
	let totalRefundTotalKopecks = 0;
	let totalNetRevenueKopecks = 0;
	let totalOperatingExpensesKopecks = 0;
	let totalMaterialsCostKopecks = 0;
	let totalLabCostKopecks = 0;
	let totalEbitdaKopecks = 0;
	let totalNetClearingKopecks = 0;

	const rawBranches = Array.from(branchMap.values());
	for (const acc of rawBranches) {
		const netRev = acc.grossInflowKopecks - acc.refundTotalKopecks;
		totalGrossInflowKopecks += acc.grossInflowKopecks;
		totalRefundTotalKopecks += acc.refundTotalKopecks;
		totalNetRevenueKopecks += netRev;
		totalOperatingExpensesKopecks += acc.operatingExpensesKopecks;
		totalMaterialsCostKopecks += acc.materialsCostKopecks;
		totalLabCostKopecks += acc.labCostKopecks;
		const ebitda =
			netRev -
			acc.operatingExpensesKopecks -
			acc.materialsCostKopecks -
			acc.labCostKopecks;
		totalEbitdaKopecks += ebitda;
		totalNetClearingKopecks +=
			acc.clearingInflowKopecks - acc.clearingOutflowKopecks;
	}

	const branches: NetworkBranchPnlBreakdown[] = rawBranches.map((acc) => {
		const netRevenueKopecks = acc.grossInflowKopecks - acc.refundTotalKopecks;
		const netClearingKopecks =
			acc.clearingInflowKopecks - acc.clearingOutflowKopecks;
		const ebitdaKopecks =
			netRevenueKopecks -
			acc.operatingExpensesKopecks -
			acc.materialsCostKopecks -
			acc.labCostKopecks;
		const periodDays = Math.max(
			1,
			Math.ceil(
				(acc.toDate.getTime() - acc.fromDate.getTime() + 1) / 86_400_000,
			),
		);
		const capacityMinutes = Math.max(1, acc.activeChairsCount * periodDays * 12 * 60);
		return {
			clinicId: acc.clinicId,
			clinicName: acc.clinicName,
			timezone: acc.timezone,
			legalInn: acc.legalInn,
			periodStartDate: acc.periodStartDate,
			periodEndDate: acc.periodEndDate,
			grossInflowKopecks: acc.grossInflowKopecks,
			refundTotalKopecks: acc.refundTotalKopecks,
			netRevenueKopecks,
			operatingExpensesKopecks: acc.operatingExpensesKopecks,
			materialsCostKopecks: acc.materialsCostKopecks,
			labCostKopecks: acc.labCostKopecks,
			clearingInflowKopecks: acc.clearingInflowKopecks,
			clearingOutflowKopecks: acc.clearingOutflowKopecks,
			netClearingKopecks,
			ebitdaKopecks,
			revenueShareBps: computeShareBps(netRevenueKopecks, totalNetRevenueKopecks),
			activeChairsCount: acc.activeChairsCount,
			occupiedMinutes: acc.occupiedMinutes,
			utilizationBps:
				acc.activeChairsCount > 0
					? computeShareBps(acc.occupiedMinutes, capacityMinutes)
					: 0,
		};
	});

	return {
		ok: true,
		organizationId: params.organizationId,
		hqTimezone,
		from: hqWindow.fromDate.toISOString(),
		to: hqWindow.toDate.toISOString(),
		totals: {
			branchCount: branches.length,
			grossInflowKopecks: totalGrossInflowKopecks,
			refundTotalKopecks: totalRefundTotalKopecks,
			netRevenueKopecks: totalNetRevenueKopecks,
			operatingExpensesKopecks: totalOperatingExpensesKopecks,
			materialsCostKopecks: totalMaterialsCostKopecks,
			labCostKopecks: totalLabCostKopecks,
			ebitdaKopecks: totalEbitdaKopecks,
			netInterBranchClearingKopecks: totalNetClearingKopecks,
			royaltyAccrualKopecks: totalRoyaltyAccrualKopecks,
		},
		branches,
	};
}
