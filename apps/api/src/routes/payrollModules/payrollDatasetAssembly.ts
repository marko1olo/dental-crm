/**
 * payrollDatasetAssembly.ts — Pure assembly of doctor payroll datasets from raw DB rows.
 * Shared 1:1 between single-doctor `fetchDoctorPayrollDataset` and batch `fetchDoctorPayrollDatasetBatch`
 * so kopeck totals, lab allocation, proportional materials, abonements, and priorDebtCarryOverKop
 * cannot diverge between the two code paths.
 */

import {
	type DoctorCompletedServiceItem,
	type DoctorRefundDeductionItem,
	classifyPaymentFlowRecord,
	formatShortEntityCode,
	multiplyKopecksFractional,
} from "@dental/shared";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import {
	buildPayrollServicesAndAllocateLabOrders,
	type PayrollAppointmentRow,
	type TrackedDoctorLabOrder,
} from "./payrollLabAllocation.js";
import {
	type DoctorPayrollDatasetResult,
	formatDateIsoInTimeZone,
	getTreatmentItemGrossKopecks,
	type PayrollOrderDto,
	parseClosedPeriodRange,
} from "./payrollTypesAndQueries.js";

export interface RefundedPaymentRawRow {
	id: string;
	visitId: string | null;
	status: string;
	amountKopecks: bigint;
	fiscalReceiptNumber: string | null;
	fiscalReceipt: unknown;
	paidAt: Date | null;
	updatedAt: Date | null;
	note: string | null;
}

export interface OrphanAnchorVisitRawRow {
	visitId: string;
	visitStart: Date | null;
	patientId: string;
	patientName: string | null;
	cardNumber: string;
}

export interface ApptRawRow {
	id: string;
	patientId: string | null;
	status: string | null;
	startsAt: Date;
	patientName: string | null;
	cardNumber: string;
}

export interface ClinicVisitRawRow {
	id: string;
	appointmentId: string | null;
}

export interface PaidVisitRawRow {
	resolvedVisitId: string | null;
	status: string;
	amountKopecks: bigint;
	fiscalReceiptNumber: string | null;
	fiscalReceipt: unknown;
}

export interface TreatRawRow {
	id: string;
	visitId: string | null;
	toothCode: string | null;
	priceKopecks: bigint | null;
	unitPriceKopecks: bigint | null;
	discountKopecks: bigint | null;
	quantity: string | number | null;
	title: string | null;
	category: string | null;
	specialty: string | null;
	code: string | null;
	order804nCode: string | null;
	salaryPriceKopecks: bigint | null;
	tierPrices: unknown;
}

export interface PricelistRuleRawRow {
	serviceCode: string | null;
	serviceName: string | null;
	doctorPayrollPercent: string | number | null;
	doctorPayrollKopecks: bigint | string | number | null;
}

export interface LabOrderRawRow {
	id: string;
	patientId: string;
	toothFdi: string | null;
	appointmentId: string | null;
	treatmentPlanId: string | null;
	labCostKopecks: bigint | null;
	completedAt: Date | null;
	createdAt: Date;
}

export interface ClosedStatementRawRow {
	period: string;
	netPayoutKopecks: bigint | null;
	negativeCarryOverKopecks: bigint | null;
	totalAccruedKopecks?: bigint | null | undefined;
	createdAt: Date;
}

export interface InvDeductionRawRow {
	visitId: string | null;
	transactionType: string;
	unitCostKopecks: bigint | string | null;
	qty: string | number | null;
	quantityChanged: string | number | null;
	isOverhead: boolean | null;
}

export interface AbonementUsageRawRow {
	usageId: string;
	redeemedAt: Date;
	allocatedRevenueKopecks: bigint | null;
	listPriceSnapshotKopecks: bigint | null;
	patientName: string | null;
	abonementTitle: string | null;
	serviceCode: string | null;
	serviceCategory: string | null;
	serviceSalaryPriceKopecks: bigint | null;
	visitId: string | null;
}

export interface DoctorPayrollRawRows {
	shiftsCount: number;
	cashMethodApptIds: string[];
	refundedPaymentRows: RefundedPaymentRawRow[];
	orphanAnchorVisits: OrphanAnchorVisitRawRow[];
	appts: ApptRawRow[];
	clinicVisits: ClinicVisitRawRow[];
	paidVisitRows: PaidVisitRawRow[];
	treats: TreatRawRow[];
	pricelistRules: PricelistRuleRawRow[];
	docLabOrders: LabOrderRawRow[];
	closedStatements: ClosedStatementRawRow[];
	invDeductions: InvDeductionRawRow[];
	abonementUsageRows: AbonementUsageRawRow[];
	pendingClawbackKop?: number | undefined;
}

function toBuilderApptRow(a: ApptRawRow): PayrollAppointmentRow {
	return {
		id: a.id,
		patientId: a.patientId ?? "",
		status: a.status,
		startsAt: a.startsAt,
		patientName: a.patientName,
		cardNumber: a.cardNumber,
	};
}

export function assembleDoctorDataset(params: {
	resolvedDocId: string;
	fromStr: string;
	toStr: string;
	fromDate: Date;
	clinicTimeZone: string;
	raw: DoctorPayrollRawRows;
}): DoctorPayrollDatasetResult {
	const { resolvedDocId, fromStr, toStr, fromDate, clinicTimeZone, raw } = params;
	const {
		shiftsCount,
		refundedPaymentRows,
		orphanAnchorVisits,
		appts,
		clinicVisits,
		paidVisitRows,
		treats,
		pricelistRules,
		docLabOrders,
		closedStatements,
		invDeductions,
		abonementUsageRows,
	} = raw;

	const refundDeductions: DoctorRefundDeductionItem[] = [];
	for (const ref of refundedPaymentRows) {
		const flow = classifyPaymentFlowRecord(ref, "flow");
		if (flow.kind !== "refund" || flow.absKopecks <= 0n) continue;
		const refKop = requireSafeKopecksNumber(flow.absKopecks, "payroll.refundDeductionKop");
		refundDeductions.push({
			serviceId: ref.id,
			serviceNameRu: "Возврат пациенту по чеку",
			refundedGrossKop: refKop,
			receiptNumber: ref.fiscalReceiptNumber ?? undefined,
			reasonRu: ref.note ?? "Возврат денежных средств пациенту",
			dateIso: formatDateIsoInTimeZone(ref.updatedAt || ref.paidAt || fromDate, clinicTimeZone),
			doctorId: resolvedDocId,
			performerId: resolvedDocId,
		});
	}

	const visitIds = clinicVisits.map((v) => v.id);
	const visitToAppt = new Map(clinicVisits.map((v) => [v.id, v.appointmentId]));

	const orphanPseudoAppts: PayrollAppointmentRow[] = orphanAnchorVisits.map((orphan) => ({
		id: `orphan-visit:${orphan.visitId}`,
		patientId: orphan.patientId,
		status: null,
		startsAt: orphan.visitStart ? new Date(orphan.visitStart) : null,
		patientName: orphan.patientName,
		cardNumber: orphan.cardNumber,
	}));
	for (const orphan of orphanAnchorVisits) {
		visitIds.push(orphan.visitId);
		visitToAppt.set(orphan.visitId, `orphan-visit:${orphan.visitId}`);
	}

	const paidKopBigByVisit = new Map<string, bigint>();
	const fiscalReceiptByVisit = new Map<string, string>();
	for (const p of paidVisitRows) {
		if (!p.resolvedVisitId) continue;
		const flow = classifyPaymentFlowRecord(p, "flow");
		if (flow.kind !== "payment" || flow.absKopecks <= 0n) continue;
		paidKopBigByVisit.set(
			p.resolvedVisitId,
			(paidKopBigByVisit.get(p.resolvedVisitId) ?? 0n) + flow.absKopecks,
		);
		if (p.fiscalReceiptNumber && !fiscalReceiptByVisit.has(p.resolvedVisitId)) {
			fiscalReceiptByVisit.set(p.resolvedVisitId, p.fiscalReceiptNumber);
		}
	}
	const paidKopByVisit = new Map<string, number>();
	for (const [visitId, kopBig] of paidKopBigByVisit.entries()) {
		paidKopByVisit.set(visitId, requireSafeKopecksNumber(kopBig, "payroll.paidKopByVisit"));
	}

	const salaryRuleByServiceKey = new Map<string, { salaryPriceKop?: number | undefined; customCommissionPercent?: number | undefined }>();
	for (const pr of pricelistRules) {
		const salaryPriceKopRaw = pr.doctorPayrollKopecks != null && Number(pr.doctorPayrollKopecks) > 0
			? Number(pr.doctorPayrollKopecks)
			: undefined;
		const customPctRaw = Number(pr.doctorPayrollPercent || 0) > 0 ? Number(pr.doctorPayrollPercent) : undefined;
		const ruleVal = {
			salaryPriceKop: salaryPriceKopRaw,
			customCommissionPercent: customPctRaw,
		};
		if (pr.serviceCode?.trim()) {
			salaryRuleByServiceKey.set(`code:${pr.serviceCode.trim().toLowerCase()}`, ruleVal);
		}
		if (pr.serviceName?.trim()) {
			salaryRuleByServiceKey.set(`name:${pr.serviceName.trim().toLowerCase()}`, ruleVal);
		}
	}

	const totalGrossByVisit = new Map<string, number>();
	for (const t of treats) {
		if (t.visitId) {
			const gKop = getTreatmentItemGrossKopecks(t);
			totalGrossByVisit.set(t.visitId, (totalGrossByVisit.get(t.visitId) || 0) + gKop);
		}
	}
	const remainingPaidKopByVisit = new Map<string, number>(paidKopByVisit);

	let eligibleLabOrders = docLabOrders;
	let priorDebtCarryOverKop = 0;
	let cumulativeYtdGrossBig = 0n;

	if (closedStatements.length > 0) {
		// При кросс-годовом диапазоне (например 2025-12..2026-01) НДФЛ считается по году выплаты (toStr)
		const ytdTaxYear = toStr.slice(0, 4);
		const currentMonthKey = fromStr.slice(0, 7);
		const currentExactKey = `${fromStr.slice(0, 10)}..${toStr.slice(0, 10)}`;
		const closedRanges: { start: number; end: number }[] = [];
		const sortedClosed = [...closedStatements].sort((a, b) => {
			const endA = parseClosedPeriodRange(a.period, clinicTimeZone)?.end.getTime() ?? new Date(a.createdAt).getTime();
			const endB = parseClosedPeriodRange(b.period, clinicTimeZone)?.end.getTime() ?? new Date(b.createdAt).getTime();
			if (endB !== endA) return endB - endA;
			return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
		});
		let foundLatestPrior = false;

		for (const cs of sortedClosed) {
			if (cs.period === currentMonthKey || cs.period === currentExactKey) {
				continue;
			}
			const parsed = parseClosedPeriodRange(cs.period, clinicTimeZone);
			if (parsed && parsed.end.getTime() < fromDate.getTime()) {
				if (!foundLatestPrior) {
					foundLatestPrior = true;
					const priorCarryKop = requireSafeKopecksNumber(
						cs.negativeCarryOverKopecks ?? 0n,
						"payroll.priorDebtCarryOverKop",
					);
					if (priorCarryKop > 0) {
						priorDebtCarryOverKop = priorCarryKop;
					}
				}
				if (cs.period.slice(0, 4) === ytdTaxYear) {
					const accruedKop = cs.totalAccruedKopecks ?? 0n;
					if (accruedKop > 0n) {
						cumulativeYtdGrossBig += accruedKop;
					}
				}
			}
			if (parsed) {
				closedRanges.push({
					start: parsed.start.getTime(),
					end: parsed.end.getTime(),
				});
			}
		}

		if (closedRanges.length > 0) {
			eligibleLabOrders = docLabOrders.filter((lo) => {
				const dateVal = lo.completedAt || lo.createdAt;
				if (!dateVal) return true;
				const t = new Date(dateVal).getTime();
				return !closedRanges.some((cr) => t >= cr.start && t <= cr.end);
			});
		}
	}

	const trackedLabOrders: TrackedDoctorLabOrder[] = eligibleLabOrders.map((lo) => ({
		id: lo.id,
		patientId: lo.patientId,
		toothFdi: lo.toothFdi,
		appointmentId: lo.appointmentId,
		treatmentPlanId: lo.treatmentPlanId,
		remainingCostKop: Number(lo.labCostKopecks ?? 0),
	}));

	const rawMatCostByVisit = new Map<string, number>();
	for (const inv of invDeductions) {
		if (!inv.visitId || inv.isOverhead) continue;
		const unitCostKop = Number(inv.unitCostKopecks ?? 0);
		const rawQty = inv.qty ?? inv.quantityChanged ?? 0;
		const absQty = Math.abs(Number(rawQty || 0));
		const cKop = unitCostKop > 0 && absQty > 0 ? multiplyKopecksFractional(unitCostKop, absQty) : 0;
		const signedKop = inv.transactionType === "storno" ? -cKop : cKop;
		rawMatCostByVisit.set(
			inv.visitId,
			(rawMatCostByVisit.get(inv.visitId) || 0) + signedKop,
		);
	}
	const matCostByVisit = new Map<string, number>();
	for (const [visitId, totalKop] of rawMatCostByVisit.entries()) {
		matCostByVisit.set(visitId, Math.max(0, totalKop));
	}

	const matCostByTreatmentId = new Map<string, number>();
	const treatsByVisit = new Map<string, TreatRawRow[]>();
	for (const t of treats) {
		if (t.visitId) {
			const list = treatsByVisit.get(t.visitId) ?? [];
			list.push(t);
			treatsByVisit.set(t.visitId, list);
		}
	}

	for (const [vId, vTreats] of treatsByVisit) {
		const totalMatKop = matCostByVisit.get(vId) || 0;
		const totalGrossKop = totalGrossByVisit.get(vId) || 0;
		if (totalMatKop <= 0 || totalGrossKop <= 0) continue;

		let remainingMatKop = totalMatKop;
		for (let i = 0; i < vTreats.length; i++) {
			const treat = vTreats[i];
			if (!treat) continue;
			const gKop = getTreatmentItemGrossKopecks(treat);

			let allocatedMat = 0;
			if (i === vTreats.length - 1) {
				allocatedMat = Math.min(gKop, remainingMatKop);
			} else {
				const proportional = totalGrossKop > 0
					? Number((BigInt(totalMatKop) * BigInt(gKop)) / BigInt(totalGrossKop))
					: 0;
				allocatedMat = Math.min(gKop, Math.min(proportional, remainingMatKop));
			}
			remainingMatKop = Math.max(0, remainingMatKop - allocatedMat);
			matCostByTreatmentId.set(treat.id, allocatedMat);
		}
	}

	const abonementCoveredVisitIds = new Set(
		abonementUsageRows
			.map((ab) => ab.visitId)
			.filter((id): id is string => typeof id === "string" && id.length > 0),
	);
	const builderTreats = abonementCoveredVisitIds.size > 0
		? treats.filter((t) => !(t.visitId && abonementCoveredVisitIds.has(t.visitId)))
		: treats;

	const {
		orders: builtOrders,
		completedServices: builtServices,
		unallocatedLabKop,
	} = buildPayrollServicesAndAllocateLabOrders({
		treats: builderTreats,
		appts: [...appts.map(toBuilderApptRow), ...orphanPseudoAppts],
		visitToAppt,
		totalGrossByVisit,
		paidKopByVisit,
		remainingPaidKopByVisit,
		fiscalReceiptByVisit,
		trackedLabOrders,
		matCostByTreatmentId,
		salaryRuleByServiceKey,
		resolvedDocId,
		fromStr,
		toStr,
		clinicTimeZone,
	});

	for (const ab of abonementUsageRows) {
		const grossKop = requireSafeKopecksNumber(
			ab.allocatedRevenueKopecks ?? 0n,
			"payroll.abonementAllocatedRevenueKopecks",
		);
		const listKopRaw = requireSafeKopecksNumber(
			ab.listPriceSnapshotKopecks ?? ab.allocatedRevenueKopecks ?? 0n,
			"payroll.abonementListPriceKopecks",
		);
		const listKop = Math.max(grossKop, listKopRaw);
		const discountKop = Math.max(0, listKop - grossKop);
		const ruleByCode = ab.serviceCode
			? salaryRuleByServiceKey.get(`code:${ab.serviceCode.trim().toLowerCase()}`)
			: undefined;
		const ruleByName = ab.abonementTitle
			? salaryRuleByServiceKey.get(`name:${ab.abonementTitle.trim().toLowerCase()}`)
			: undefined;
		const matchedRule = ruleByCode ?? ruleByName;
		const catalogSalaryKop =
			ab.serviceSalaryPriceKopecks != null && Number(ab.serviceSalaryPriceKopecks) > 0
				? requireSafeKopecksNumber(
						ab.serviceSalaryPriceKopecks,
						"payroll.abonementSalaryPriceKopecks",
					)
				: undefined;
		const catRaw = (ab.serviceCategory ?? "therapy").toLowerCase();
		const category: DoctorCompletedServiceItem["category"] =
			catRaw === "orthopedics" ||
			catRaw === "surgery" ||
			catRaw === "orthodontics" ||
			catRaw === "hygiene" ||
			catRaw === "retail_hygiene" ||
			catRaw === "pediatric"
				? catRaw
				: "therapy";
		const abMatCostKop = ab.visitId ? Math.max(0, matCostByVisit.get(ab.visitId) ?? 0) : 0;
		const abDateIso = formatDateIsoInTimeZone(ab.redeemedAt, clinicTimeZone);
		const abServiceName = `Абонемент: ${ab.abonementTitle || "Визит по пакету"}`;
		const abPatientName = ab.patientName?.trim() || "";
		const abCardNumber = ab.visitId ? `V-${formatShortEntityCode(ab.visitId, 6)}` : "АБ";
		const abId = `abonement_usage:${ab.usageId}`;

		builtServices.push({
			id: abId,
			dateIso: abDateIso,
			patientName: abPatientName,
			medicalCardNumber: abCardNumber,
			serviceNameRu: abServiceName,
			category,
			grossRevenueKop: grossKop,
			listPriceKop: listKop,
			discountKop,
			...(matchedRule?.salaryPriceKop ?? catalogSalaryKop
				? { salaryPriceKop: matchedRule?.salaryPriceKop ?? catalogSalaryKop }
				: {}),
			...(matchedRule?.customCommissionPercent !== undefined
				? { customCommissionPercent: matchedRule.customCommissionPercent }
				: {}),
			labCostKop: 0,
			materialCostKop: abMatCostKop,
			paymentSource: "deposit",
			isPaid: true,
			paidAmountKop: grossKop,
			actuallyPaidGrossKop: grossKop,
			doctorId: resolvedDocId,
			performerId: resolvedDocId,
		});
		builtOrders.push({
			id: abId,
			visitId: ab.visitId ?? null,
			dateIso: abDateIso,
			patientName: abPatientName,
			medicalCardNumber: abCardNumber,
			serviceNameRu: abServiceName,
			category,
			categoryLabelRu: "Абонемент",
			grossKopecks: grossKop,
			listPriceKopecks: listKop,
			discountKopecks: discountKop,
			...(matchedRule?.salaryPriceKop ?? catalogSalaryKop
				? { salaryPriceKopecks: matchedRule?.salaryPriceKop ?? catalogSalaryKop }
				: {}),
			labCostKopecks: 0,
			materialCostKopecks: abMatCostKop,
			isPaid54Fz: true,
			paidKopecks: grossKop,
			doctorId: resolvedDocId,
		});
	}

	const orders: PayrollOrderDto[] = builtOrders;
	const pendingClawbackKop = Math.max(0, Math.trunc(raw.pendingClawbackKop ?? 0));
	const cumulativeYtdGrossKop = requireSafeKopecksNumber(
		cumulativeYtdGrossBig,
		"payroll.cumulativeYtdGrossKop",
	);
	return {
		shiftsCount,
		orders,
		completedServices: builtServices,
		refundDeductions,
		unallocatedLabKop,
		priorDebtCarryOverKop,
		pendingClawbackKop,
		cumulativeYtdGrossKop,
	};
}
