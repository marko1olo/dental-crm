import { resolveAssistantShiftRateRule } from "../reports/managerReports/assistantPayrollReports.js";
import {
	basisPointsFromPercent,
	computeAcquiringFeeKopecks,
	computeEstimatedSnoTaxKopecks,
	computeVisitUnitEconomicsFormula,
	formatDateKeyInTimeZone,
	parseMdlpDataMatrix,
	parseStrictFiniteNumber,
	percentageOfKopecks,
	SNO_TAX_SYSTEMS,
	toExactKopecks,
	type ImplantScanMarginInput,
	type SnoTaxSystem,
	type VisitUnitEconomicsComputed,
} from "@dental/shared";
import { and, asc, eq, inArray, ne, or } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	isIncomePaymentRowSql,
	isPaymentInPlaceRefundedSql,
	isPaymentRefundFlowSql,
	paymentAbsKopecksSql,
} from "../../db/paymentRefundSql.js";
import {
	appointments,
	chairs,
	clinics,
	clinicSettingsV2,
	inventoryItems,
	inventoryTransactions,
	labOrderRevisions,
	labOrders,
	labSettlementActs,
	patientImplantInstallations,
	patientInvoices,
	payments,
	serviceCatalogItems,
	treatmentItems,
	visits,
	visitUnitEconomics,
} from "../../db/schema.js";
import { toSafeKopecksNumber } from "../../lib/moneyBigint.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { resolveDoctorCommissionContext } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { fefoStockService } from "../inventory/fefoStockService.js";
import { clinicTimeZone, DEFAULT_CLINIC_TIME_ZONE } from "../reports/managerReports/timezone.js";
import { TaskQueueService } from "../tasks/TaskQueueService.js";
import { SupplyEdoDomainError } from "./supplyEdoErrors.js";

const logger = createApiLogger("unitEconomicsMaterializer");
let supplyEdoHandlersRegistered = false;

interface ClinicFinanceParams {
	taxSystem: SnoTaxSystem;
	taxRateBpsOverride?: number | undefined;
	cardBps?: number | undefined;
	sbpBps?: number | undefined;
	defaultDoctorCommissionPercent: number | null;
	discountAllocationModel: "clinic_absorbs" | "shared_proportional" | "doctor_absorbs";
}

function readUuidField(obj: Record<string, unknown>, key: string): string | null {
	const raw = obj[key];
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	return trimmed.length > 0 ? trimmed : null;
}

function parseSnoSystem(raw: unknown): SnoTaxSystem {
	if (typeof raw !== "string") return "usn_income";
	for (const candidate of SNO_TAX_SYSTEMS) {
		if (candidate === raw) return candidate;
	}
	return "usn_income";
}

function parseNumberSetting(raw: unknown): number | undefined {
	if (typeof raw === "number" && Number.isFinite(raw)) {
		return raw;
	}
	if (isPlainRecord(raw) && typeof raw.value === "number" && Number.isFinite(raw.value)) {
		return raw.value;
	}
	return undefined;
}

async function loadClinicFinanceParams(
	tx: TenantDb,
	organizationId: string,
	clinicId: string | null,
): Promise<ClinicFinanceParams> {
	const targetKeys = [
		"finance.tax.system",
		"finance.tax.rate_bps",
		"finance.acquiring.card_fee_bps",
		"finance.acquiring.sbp_fee_bps",
		"finance.payroll.default_doctor_commission_percent",
		"finance.payroll.discount_allocation_model",
	];
	const rows = await tx
		.select({
			scopeType: clinicSettingsV2.scopeType,
			scopeId: clinicSettingsV2.scopeId,
			settingKey: clinicSettingsV2.settingKey,
			valueJson: clinicSettingsV2.valueJson,
		})
		.from(clinicSettingsV2)
		.where(
			and(
				eq(clinicSettingsV2.organizationId, organizationId),
				inArray(clinicSettingsV2.settingKey, targetKeys),
				or(
					eq(clinicSettingsV2.scopeType, "org"),
					clinicId
						? and(
								eq(clinicSettingsV2.scopeType, "branch"),
								eq(clinicSettingsV2.scopeId, clinicId),
							)
						: undefined,
				),
			),
		);

	const resolved = new Map<string, unknown>();
	for (const row of rows) {
		if (row.scopeType === "org") {
			resolved.set(row.settingKey, row.valueJson);
		}
	}
	for (const row of rows) {
		if (row.scopeType === "branch") {
			resolved.set(row.settingKey, row.valueJson);
		}
	}

	const rawTaxSys = resolved.get("finance.tax.system");
	const taxSystem = parseSnoSystem(
		isPlainRecord(rawTaxSys) ? rawTaxSys.value : rawTaxSys,
	);
	const taxRateBpsOverride = parseNumberSetting(resolved.get("finance.tax.rate_bps"));
	const cardBps = parseNumberSetting(resolved.get("finance.acquiring.card_fee_bps"));
	const sbpBps = parseNumberSetting(resolved.get("finance.acquiring.sbp_fee_bps"));
	const rawDefaultCommission = parseNumberSetting(
		resolved.get("finance.payroll.default_doctor_commission_percent"),
	);
	const defaultDoctorCommissionPercent =
		rawDefaultCommission !== undefined
			? Math.max(0, Math.min(100, rawDefaultCommission))
			: null;

	const rawDiscountModel = resolved.get("finance.payroll.discount_allocation_model");
	const discountModelCandidate = isPlainRecord(rawDiscountModel)
		? rawDiscountModel.value
		: rawDiscountModel;
	const discountAllocationModel =
		discountModelCandidate === "clinic_absorbs" ||
		discountModelCandidate === "doctor_absorbs" ||
		discountModelCandidate === "shared_proportional"
			? discountModelCandidate
			: "shared_proportional";

	return {
		taxSystem,
		...(taxRateBpsOverride !== undefined ? { taxRateBpsOverride } : {}),
		...(cardBps !== undefined ? { cardBps } : {}),
		...(sbpBps !== undefined ? { sbpBps } : {}),
		defaultDoctorCommissionPercent,
		discountAllocationModel,
	};
}

function isImplantInventoryTransaction(row: {
	metadata: Record<string, unknown> | null;
	notes: string | null;
}): boolean {
	if (row.metadata && row.metadata.source === "implant_screw") {
		return true;
	}
	if (typeof row.notes === "string" && row.notes.startsWith("Имплантат ")) {
		return true;
	}
	return false;
}

function readImplantCostFromFinancials(raw: unknown): number {
	if (!isPlainRecord(raw)) return 0;
	const nested = isPlainRecord(raw.financials) ? raw.financials : raw;
	const kopecks = nested.implantCostKopecks;
	if (typeof kopecks === "number" && Number.isFinite(kopecks) && kopecks > 0) {
		return Math.round(kopecks);
	}
	return 0;
}

export async function recomputeVisitUnitEconomics(
	tx: TenantDb,
	organizationId: string,
	visitId: string,
): Promise<VisitUnitEconomicsComputed | null> {
	const [visitRow] = await tx
		.select({
			id: visits.id,
			organizationId: visits.organizationId,
			patientId: visits.patientId,
			appointmentId: visits.appointmentId,
			createdAt: visits.createdAt,
			isTrainingSandbox: visits.isTrainingSandbox,
		})
		.from(visits)
		.where(and(eq(visits.organizationId, organizationId), eq(visits.id, visitId)))
		.limit(1);

	if (!visitRow || visitRow.isTrainingSandbox) {
		return null;
	}

	const apptRow = visitRow.appointmentId
		? (
				await tx
					.select({
						id: appointments.id,
						doctorUserId: appointments.doctorUserId,
						assistantUserId: appointments.assistantUserId,
						chairId: appointments.chairId,
						startsAt: appointments.startsAt,
						endsAt: appointments.endsAt,
					})
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, organizationId),
							eq(appointments.id, visitRow.appointmentId),
						),
					)
					.limit(1)
			)[0] ?? null
		: null;

	const chairRow = apptRow?.chairId
		? (
				await tx
					.select({ id: chairs.id, clinicId: chairs.clinicId })
					.from(chairs)
					.where(
						and(
							eq(chairs.organizationId, organizationId),
							eq(chairs.id, apptRow.chairId),
						),
					)
					.limit(1)
			)[0] ?? null
		: null;

	const itemRows = await tx
		.select({
			id: treatmentItems.id,
			serviceId: treatmentItems.serviceId,
			invoiceId: treatmentItems.invoiceId,
			title: treatmentItems.title,
			quantity: treatmentItems.quantity,
			priceKopecks: treatmentItems.priceKopecks,
			unitPriceKopecks: treatmentItems.unitPriceKopecks,
			discountKopecks: treatmentItems.discountKopecks,
			plannedDoctorUserId: treatmentItems.plannedDoctorUserId,
			plannedChairId: treatmentItems.plannedChairId,
		})
		.from(treatmentItems)
		.where(
			and(
				eq(treatmentItems.organizationId, organizationId),
				eq(treatmentItems.visitId, visitId),
				ne(treatmentItems.status, "cancelled"),
			),
		);

	const invoiceRows = await tx
		.select({
			id: patientInvoices.id,
			clinicId: patientInvoices.clinicId,
			totalPriceKopecks: patientInvoices.totalPriceKopecks,
			status: patientInvoices.status,
		})
		.from(patientInvoices)
		.where(
			and(
				eq(patientInvoices.organizationId, organizationId),
				eq(patientInvoices.visitId, visitId),
				ne(patientInvoices.status, "cancelled"),
			),
		);

	const invoiceIds = new Set<string>(invoiceRows.map((inv) => inv.id));
	for (const item of itemRows) {
		if (item.invoiceId) invoiceIds.add(item.invoiceId);
	}
	const invoiceIdList = Array.from(invoiceIds);

	const paymentCondition =
		invoiceIdList.length > 0
			? or(
					eq(payments.visitId, visitId),
					inArray(payments.invoiceId, invoiceIdList),
				)
			: eq(payments.visitId, visitId);

	const paymentRows = await tx
		.select({
			id: payments.id,
			clinicId: payments.clinicId,
			method: payments.method,
			status: payments.status,
			absKop: paymentAbsKopecksSql(),
			isIncome: isIncomePaymentRowSql(),
			isRefund: isPaymentRefundFlowSql(),
			isInPlaceVoided: isPaymentInPlaceRefundedSql(),
		})
		.from(payments)
		.where(and(eq(payments.organizationId, organizationId), paymentCondition));

	let clinicId: string | null =
		paymentRows.find((p) => p.clinicId)?.clinicId ??
		invoiceRows.find((inv) => inv.clinicId)?.clinicId ??
		chairRow?.clinicId ??
		null;

	if (!clinicId) {
		const [firstClinic] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.orderBy(asc(clinics.createdAt))
			.limit(1);
		clinicId = firstClinic?.id ?? null;
	}

	const doctorUserId =
		apptRow?.doctorUserId ??
		itemRows.find((i) => i.plannedDoctorUserId)?.plannedDoctorUserId ??
		null;
	const chairId =
		apptRow?.chairId ??
		itemRows.find((i) => i.plannedChairId)?.plannedChairId ??
		null;

	const tz = (await clinicTimeZone(organizationId, tx)) ?? DEFAULT_CLINIC_TIME_ZONE;
	const anchorDate = apptRow?.startsAt ?? visitRow.createdAt;
	const serviceDate = formatDateKeyInTimeZone(anchorDate, tz);

	let grossBilledKopecks = 0;
	let discountKopecks = 0;
	const serviceIds: string[] = [];

	for (const item of itemRows) {
		const qtyNum = Number.parseFloat(item.quantity ?? "1");
		const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
		const itemPriceKop = toSafeKopecksNumber(item.priceKopecks ?? 0n);
		const itemUnitPriceKop = toSafeKopecksNumber(item.unitPriceKopecks ?? 0n);
		const itemDiscountKop = toSafeKopecksNumber(item.discountKopecks ?? 0n);
		const itemGross =
			itemPriceKop > 0
				? itemPriceKop
				: Math.round(itemUnitPriceKop * safeQty);
		grossBilledKopecks += Math.max(0, itemGross);
		discountKopecks += Math.max(0, itemDiscountKop);
		if (item.serviceId) serviceIds.push(item.serviceId);
	}

	if (itemRows.length === 0 && invoiceRows.length > 0) {
		for (const inv of invoiceRows) {
			grossBilledKopecks += Math.max(
				0,
				toSafeKopecksNumber(inv.totalPriceKopecks ?? 0n),
			);
		}
	}

	const serviceCatalogRows =
		serviceIds.length > 0
			? await tx
					.select({
						id: serviceCatalogItems.id,
						code: serviceCatalogItems.code,
						category: serviceCatalogItems.category,
						durationMinutes: serviceCatalogItems.durationMinutes,
						salaryPriceKopecks: serviceCatalogItems.salaryPriceKopecks,
					})
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, organizationId),
							inArray(serviceCatalogItems.id, serviceIds),
						),
					)
			: [];
	const serviceMap = new Map(serviceCatalogRows.map((s) => [s.id, s]));

	let chairMinutes = 30;
	if (apptRow?.startsAt && apptRow.endsAt) {
		const diffMins = Math.round(
			(apptRow.endsAt.getTime() - apptRow.startsAt.getTime()) / 60000,
		);
		chairMinutes = Math.max(10, diffMins);
	} else if (serviceCatalogRows.length > 0) {
		chairMinutes = Math.max(
			15,
			serviceCatalogRows.reduce((acc, s) => acc + Math.max(0, s.durationMinutes), 0),
		);
	}

	let netPaidKopecks = 0;
	let cardKopecks = 0;
	let sbpKopecks = 0;
	for (const p of paymentRows) {
		if (p.isInPlaceVoided) continue;
		const absKop = Number(p.absKop ?? 0);
		if (absKop <= 0) continue;
		const method = (p.method ?? "").toLowerCase();
		if (p.isIncome) {
			netPaidKopecks += absKop;
			if (method === "card" || method === "acquiring" || method === "pos") {
				cardKopecks += absKop;
			} else if (method === "sbp" || method === "online") {
				sbpKopecks += absKop;
			}
		} else if (p.isRefund) {
			netPaidKopecks -= absKop;
			if (method === "card" || method === "acquiring" || method === "pos") {
				cardKopecks = Math.max(0, cardKopecks - absKop);
			} else if (method === "sbp" || method === "online") {
				sbpKopecks = Math.max(0, sbpKopecks - absKop);
			}
		}
	}

	const financeParams = await loadClinicFinanceParams(
		tx,
		organizationId,
		clinicId,
	);
	const acquiringFeeKopecks = computeAcquiringFeeKopecks(
		{ cardKopecks, sbpKopecks },
		{
			...(financeParams.cardBps !== undefined ? { cardBps: financeParams.cardBps } : {}),
			...(financeParams.sbpBps !== undefined ? { sbpBps: financeParams.sbpBps } : {}),
		},
	);

	// 1. Расходники BOM и импланты по партиям
	const invTxRows = await tx
		.select({
			id: inventoryTransactions.id,
			qty: inventoryTransactions.qty,
			quantityChanged: inventoryTransactions.quantityChanged,
			unitCostKopecks: inventoryTransactions.unitCostKopecks,
			transactionType: inventoryTransactions.transactionType,
			isOverdraft: inventoryTransactions.isOverdraft,
			metadata: inventoryTransactions.metadata,
			notes: inventoryTransactions.notes,
		})
		.from(inventoryTransactions)
		.where(
			and(
				eq(inventoryTransactions.organizationId, organizationId),
				eq(inventoryTransactions.visitId, visitId),
				inArray(inventoryTransactions.transactionType, [
					"auto_deduct",
					"manual_writeoff",
					"emergency_overdraft",
					"shift_batch_deduction",
				]),
			),
		);

	let materialsBomKopecks = 0;
	let implantsLotKopecks = 0;
	let hasSoftNegativeMaterials = false;
	let hasImplantInvTx = false;

	for (const invTx of invTxRows) {
		const rawQty = parseStrictFiniteNumber(invTx.qty ?? invTx.quantityChanged);
		const absQty = rawQty !== null ? Math.abs(rawQty) : 0;
		const txUnitCostKop = toSafeKopecksNumber(invTx.unitCostKopecks);
		const rowCostKop = Math.round(absQty * Math.max(0, txUnitCostKop));
		if (invTx.isOverdraft || invTx.unitCostKopecks === 0n) {
			hasSoftNegativeMaterials = true;
		}
		if (isImplantInventoryTransaction(invTx)) {
			hasImplantInvTx = true;
			implantsLotKopecks += rowCostKop;
		} else {
			materialsBomKopecks += rowCostKop;
		}
	}

	if (!hasImplantInvTx) {
		const implantInstallRows = await tx
			.select({
				id: patientImplantInstallations.id,
				financialsJsonb: patientImplantInstallations.financialsJsonb,
			})
			.from(patientImplantInstallations)
			.where(
				and(
					eq(patientImplantInstallations.organizationId, organizationId),
					eq(patientImplantInstallations.visitId, visitId),
				),
			);
		for (const inst of implantInstallRows) {
			implantsLotKopecks += readImplantCostFromFinancials(inst.financialsJsonb);
		}
	}

	// 2. ЗТЛ затраты (lab_orders + корректировки lab_order_revisions по актам сверки 0318)
	let labCostKopecks = 0;
	if (visitRow.appointmentId) {
		const linkedLabOrders = await tx
			.select({
				id: labOrders.id,
				labCostKopecks: labOrders.labCostKopecks,
				isWarranty: labOrders.isWarranty,
				warrantyLiabilityType: labOrders.warrantyLiabilityType,
				settledActId: labOrders.settledActId,
			})
			.from(labOrders)
			.where(
				and(
					eq(labOrders.organizationId, organizationId),
					eq(labOrders.linkedAppointmentId, visitRow.appointmentId),
					ne(labOrders.status, "cancelled"),
				),
			);

		if (linkedLabOrders.length > 0) {
			const labOrderIds = linkedLabOrders.map((o) => o.id);
			const revisionRows = await tx
				.select({
					labOrderId: labOrderRevisions.labOrderId,
					deltaCostKopecks: labOrderRevisions.deltaCostKopecks,
					settledActId: labOrderRevisions.settledActId,
				})
				.from(labOrderRevisions)
				.where(
					and(
						eq(labOrderRevisions.organizationId, organizationId),
						inArray(labOrderRevisions.labOrderId, labOrderIds),
					),
				);

			const actIds = new Set<string>();
			for (const ord of linkedLabOrders) {
				if (ord.settledActId) actIds.add(ord.settledActId);
			}
			for (const rev of revisionRows) {
				if (rev.settledActId) actIds.add(rev.settledActId);
			}
			const approvedActs =
				actIds.size > 0
					? new Set(
							(
								await tx
									.select({ id: labSettlementActs.id })
									.from(labSettlementActs)
									.where(
										and(
											eq(labSettlementActs.organizationId, organizationId),
											inArray(labSettlementActs.id, Array.from(actIds)),
											inArray(labSettlementActs.status, ["approved", "paid"]),
										),
									)
							).map((a) => a.id),
						)
					: new Set<string>();

			for (const ord of linkedLabOrders) {
				const isLabWarrantyFault =
					ord.isWarranty && ord.warrantyLiabilityType === "lab_defect";
				if (!isLabWarrantyFault) {
					labCostKopecks += Math.max(0, Number(ord.labCostKopecks));
				}
			}
			for (const rev of revisionRows) {
				if (!rev.settledActId || approvedActs.has(rev.settledActId)) {
					labCostKopecks += toSafeKopecksNumber(rev.deltaCostKopecks);
				}
			}
			labCostKopecks = Math.max(0, labCostKopecks);
		}
	}

	// 3. Оплата труда врача и ассистента в копейках
	let payrollCostKopecks = 0;
	if (doctorUserId) {
		const commCtx = await resolveDoctorCommissionContext(
			tx,
			organizationId,
			doctorUserId,
			undefined,
			{
				...(financeParams.defaultDoctorCommissionPercent !== null
					? { fallbackBasePercent: financeParams.defaultDoctorCommissionPercent }
					: {}),
				effectiveAsOfDate: anchorDate,
			},
		);
		if (
			!commCtx.rateConfigured &&
			commCtx.pricelistPercentByCode.size === 0 &&
			commCtx.pricelistPercentByName.size === 0
		) {
			logger.warn(
				{ organizationId, visitId, doctorUserId },
				"Doctor commission rate is not configured; unit economics payroll cost defaults to 0 until configured",
			);
		}

		if (itemRows.length > 0) {
			const totalItemsBilled = Math.max(1, grossBilledKopecks);
			const expectedAfterDiscount = Math.max(1, grossBilledKopecks - discountKopecks);
			const paidRatio =
				netPaidKopecks > 0 ? Math.min(1, netPaidKopecks / expectedAfterDiscount) : 0;

			let remainingMaterialDeduction = materialsBomKopecks + implantsLotKopecks;
			let remainingLabDeduction = labCostKopecks;

			for (let idx = 0; idx < itemRows.length; idx += 1) {
				const item = itemRows[idx];
				if (!item) continue;
				const qtyNum = Number.parseFloat(item.quantity ?? "1");
				const safeQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
				const catalog = item.serviceId ? serviceMap.get(item.serviceId) : undefined;

				const itemPriceKop = toSafeKopecksNumber(item.priceKopecks ?? 0n);
				const itemUnitPriceKop = toSafeKopecksNumber(item.unitPriceKopecks ?? 0n);
				const itemDiscountKop = toSafeKopecksNumber(item.discountKopecks ?? 0n);
				const catalogSalaryKop = catalog?.salaryPriceKopecks
					? toSafeKopecksNumber(catalog.salaryPriceKopecks)
					: 0;
				const itemGross =
					itemPriceKop > 0
						? itemPriceKop
						: Math.round(itemUnitPriceKop * safeQty);
				const itemDiscount = Math.max(0, itemDiscountKop);
				const baseGrossForDoctor =
					catalogSalaryKop > 0
						? Math.round(catalogSalaryKop * safeQty)
						: itemGross;

				let revenueBase = baseGrossForDoctor;
				if (financeParams.discountAllocationModel === "doctor_absorbs") {
					revenueBase = Math.max(0, baseGrossForDoctor - itemDiscount);
				} else if (financeParams.discountAllocationModel === "shared_proportional") {
					revenueBase = Math.max(
						0,
						Math.round((baseGrossForDoctor - itemDiscount) * (paidRatio > 0 ? paidRatio : 1)),
					);
				}

				const shareNumerator = Math.max(0, itemGross);
				const isLast = idx === itemRows.length - 1;
				const itemMatShare = isLast
					? remainingMaterialDeduction
					: Math.round(
							((materialsBomKopecks + implantsLotKopecks) * shareNumerator) /
								totalItemsBilled,
						);
				const itemLabShare = isLast
					? remainingLabDeduction
					: Math.round((labCostKopecks * shareNumerator) / totalItemsBilled);
				remainingMaterialDeduction = Math.max(0, remainingMaterialDeduction - itemMatShare);
				remainingLabDeduction = Math.max(0, remainingLabDeduction - itemLabShare);

				const netDoctorBase = Math.max(0, revenueBase - itemMatShare - itemLabShare);
				const effRate = commCtx.resolveServiceCommissionPercent(
					catalog?.category ?? "therapy",
					item.title,
					catalog?.code,
				);
				payrollCostKopecks += percentageOfKopecks(
					toExactKopecks(netDoctorBase),
					basisPointsFromPercent(effRate),
				);
			}
		} else if (netPaidKopecks > 0) {
			const netDoctorBase = Math.max(
				0,
				netPaidKopecks - materialsBomKopecks - implantsLotKopecks - labCostKopecks,
			);
			payrollCostKopecks += percentageOfKopecks(
				toExactKopecks(netDoctorBase),
				basisPointsFromPercent(commCtx.basePercent),
			);
		}
	}

	if (apptRow?.assistantUserId) {
		const { users } = await import("../../db/schema.js");
		const [assistantUser] = await tx
			.select({ uiPreferences: users.uiPreferences })
			.from(users)
			.where(
				and(
					eq(users.organizationId, organizationId),
					eq(users.id, apptRow.assistantUserId),
				),
			)
			.limit(1);
		const assistantRate = resolveAssistantShiftRateRule(assistantUser?.uiPreferences);
		if (assistantRate.rateConfigured) {
			const assistantHourlyKop =
				assistantRate.rule.overtimeHourlyRateKop > 0
					? assistantRate.rule.overtimeHourlyRateKop
					: Math.round(assistantRate.rule.baseShiftRateKop / 6);
			payrollCostKopecks += Math.round((assistantHourlyKop * chairMinutes) / 60);
		}
	}

	const deductibleCostsKopecks =
		materialsBomKopecks +
		implantsLotKopecks +
		labCostKopecks +
		acquiringFeeKopecks +
		payrollCostKopecks;

	const estimatedTaxKopecks = computeEstimatedSnoTaxKopecks({
		taxSystem: financeParams.taxSystem,
		netPaidKopecks,
		deductibleCostsKopecks,
		...(financeParams.taxRateBpsOverride !== undefined
			? { taxRateBpsOverride: financeParams.taxRateBpsOverride }
			: {}),
	});

	const computed = computeVisitUnitEconomicsFormula({
		grossBilledKopecks,
		discountKopecks,
		netPaidKopecks,
		materialsBomKopecks,
		implantsLotKopecks,
		labCostKopecks,
		acquiringFeeKopecks,
		estimatedTaxKopecks,
		payrollCostKopecks,
	});

	await tx
		.insert(visitUnitEconomics)
		.values({
			visitId,
			organizationId,
			clinicId,
			doctorUserId,
			chairId,
			serviceDate,
			chairMinutes,
			grossBilledKopecks: BigInt(computed.grossBilledKopecks),
			discountKopecks: BigInt(computed.discountKopecks),
			netPaidKopecks: BigInt(computed.netPaidKopecks),
			materialsBomKopecks: BigInt(computed.materialsBomKopecks),
			implantsLotKopecks: BigInt(computed.implantsLotKopecks),
			labCostKopecks: BigInt(computed.labCostKopecks),
			acquiringFeeKopecks: BigInt(computed.acquiringFeeKopecks),
			estimatedTaxKopecks: BigInt(computed.estimatedTaxKopecks),
			payrollCostKopecks: BigInt(computed.payrollCostKopecks),
			netContributionKopecks: BigInt(computed.netContributionKopecks),
			marginBps: computed.marginBps,
			hasSoftNegativeMaterials,
			recomputedAt: new Date(),
		})
		.onConflictDoUpdate({
			target: visitUnitEconomics.visitId,
			set: {
				clinicId,
				doctorUserId,
				chairId,
				serviceDate,
				chairMinutes,
				grossBilledKopecks: BigInt(computed.grossBilledKopecks),
				discountKopecks: BigInt(computed.discountKopecks),
				netPaidKopecks: BigInt(computed.netPaidKopecks),
				materialsBomKopecks: BigInt(computed.materialsBomKopecks),
				implantsLotKopecks: BigInt(computed.implantsLotKopecks),
				labCostKopecks: BigInt(computed.labCostKopecks),
				acquiringFeeKopecks: BigInt(computed.acquiringFeeKopecks),
				estimatedTaxKopecks: BigInt(computed.estimatedTaxKopecks),
				payrollCostKopecks: BigInt(computed.payrollCostKopecks),
				netContributionKopecks: BigInt(computed.netContributionKopecks),
				marginBps: computed.marginBps,
				hasSoftNegativeMaterials,
				recomputedAt: new Date(),
			},
		});

	return computed;
}

export async function recordImplantScanAndRecomputeMargin(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	input: ImplantScanMarginInput,
): Promise<{
	inventoryItemId: string;
	inventoryItemName: string;
	gtin: string | null;
	serialNumber: string | null;
	batchNumber: string | null;
	implantUnitCostKopecks: number;
	isOverdraft: boolean;
	unitEconomics: VisitUnitEconomicsComputed | null;
}> {
	const [visitRow] = await tx
		.select({ id: visits.id, patientId: visits.patientId })
		.from(visits)
		.where(and(eq(visits.organizationId, organizationId), eq(visits.id, input.visitId)))
		.limit(1);

	if (!visitRow) {
		throw new SupplyEdoDomainError(
			404,
			"VisitNotFound",
			"Визит для привязки имплантата не найден.",
		);
	}

	const parsedDm = input.rawDataMatrix
		? parseMdlpDataMatrix(input.rawDataMatrix)
		: null;
	const gtin = input.gtin ?? parsedDm?.gtin ?? null;
	const serialNumber = input.serialNumber ?? parsedDm?.serialNumber ?? null;
	const batchNumber = input.batchNumber ?? parsedDm?.lot ?? parsedDm?.series ?? null;

	let invItem: typeof inventoryItems.$inferSelect | undefined;
	if (input.inventoryItemId) {
		const [byId] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, organizationId),
					eq(inventoryItems.id, input.inventoryItemId),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update")
			.limit(1);
		invItem = byId;
	} else if (gtin) {
		const [byGtin] = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, organizationId),
					or(
						eq(inventoryItems.barcode, gtin),
						eq(inventoryItems.sku, gtin),
					),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update")
			.limit(1);
		invItem = byGtin;
	}

	if (!invItem) {
		throw new SupplyEdoDomainError(
			404,
			"ImplantItemNotFound",
			"Не найден имплантат на складе по указанному GTIN/артикулу.",
		);
	}

	const effectiveUnitCostKopecks =
		input.costKopecks !== undefined
			? input.costKopecks
			: Math.max(
					0,
					toSafeKopecksNumber(invItem.unitCostKopecks || invItem.pricePerUnitKopecks || 0n),
				);

	const fefoRes = await fefoStockService.deductFefo(tx, {
		organizationId,
		inventoryItemId: invItem.id,
		requiredQty: 1,
		visitId: input.visitId,
		userId: actorUserId,
		allowOverdraft: true,
		transactionType: "auto_deduct",
		metadata: {
			source: "implant_screw",
			...(gtin ? { gtin } : {}),
			...(serialNumber ? { serialNumber } : {}),
			...(batchNumber ? { batchNumber } : {}),
			...(input.toothNumberFdi !== undefined
				? { toothNumberFdi: input.toothNumberFdi }
				: {}),
		},
		notes: `Имплантат ${invItem.name}${batchNumber ? ` (партия ${batchNumber})` : ""}`,
	});

	if (input.costKopecks !== undefined && fefoRes.transactionIds?.length) {
		await tx
			.update(inventoryTransactions)
			.set({ unitCostKopecks: BigInt(input.costKopecks) })
			.where(
				and(
					eq(inventoryTransactions.organizationId, organizationId),
					inArray(inventoryTransactions.id, fefoRes.transactionIds),
				),
			);
	}

	const unitEconomics = await recomputeVisitUnitEconomics(
		tx,
		organizationId,
		input.visitId,
	);

	return {
		inventoryItemId: invItem.id,
		inventoryItemName: invItem.name,
		gtin,
		serialNumber,
		batchNumber: fefoRes.batchesUsed[0]?.batchNumber ?? batchNumber,
		implantUnitCostKopecks: effectiveUnitCostKopecks,
		isOverdraft: fefoRes.isOverdraft,
		unitEconomics,
	};
}

export function registerSupplyEdoTaskHandlers(): void {
	if (supplyEdoHandlersRegistered) return;
	supplyEdoHandlersRegistered = true;

	TaskQueueService.registerHandler("recompute_visit_unit_margin", async ({ job }) => {
		const orgId = job.organizationId;
		if (!orgId || !isPlainRecord(job.payload)) {
			return { skipped: "invalid_payload" };
		}
		const visitId = readUuidField(job.payload, "visitId");
		if (!visitId) {
			return { skipped: "missing_visit_id" };
		}
		const computed = await withTenantWriteCtx(orgId, async (tx) =>
			recomputeVisitUnitEconomics(tx, orgId, visitId),
		);
		return {
			recomputed: computed !== null,
			visitId,
			...(computed
				? {
						netContributionKopecks: computed.netContributionKopecks,
						marginBps: computed.marginBps,
					}
				: {}),
		};
	});
}

export async function enqueueVisitUnitMarginRecompute(
	organizationId: string,
	visitId: string,
	reason: string,
): Promise<void> {
	try {
		await TaskQueueService.enqueue({
			organizationId,
			queueName: "analytics",
			taskName: "recompute_visit_unit_margin",
			payload: { visitId, reason },
			idempotencyKey: `unit-margin:${organizationId}:${visitId}:${reason}`,
		});
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), organizationId, visitId, reason },
			"Не удалось поставить задачу пересчёта маржинальности визита",
		);
	}
}
