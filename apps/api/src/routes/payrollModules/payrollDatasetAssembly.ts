/**
 * payrollDatasetAssembly.ts — Pure assembly of doctor payroll datasets from raw DB rows.
 * Shared 1:1 between single-doctor `fetchDoctorPayrollDataset` and batch `fetchDoctorPayrollDatasetBatch`
 * so kopeck totals, lab allocation, proportional materials, abonements, and priorDebtCarryOverKop
 * cannot diverge between the two code paths.
 */

import {
	basisPointsFromPercent,
	type CashAdvanceAllocationPolicy,
	type DoctorCompletedServiceItem,
	type DoctorPayrollStornoLineItem,
	type DoctorRefundDeductionItem,
	type IdentSalaryModel,
	type Kopecks,
	classifyPaymentFlowRecord,
	computeEffectiveDoctorBaseAfterRefund,
	formatShortEntityCode,
	multiplyKopecksFractional,
	percentageOfKopecks,
	resolveIdentItemBasis,
} from "@dental/shared";
import { allocateHamiltonBigInt } from "../../lib/moneyBigint.js";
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
	serviceId?: string | null | undefined;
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
	unitsDeducted?: number | null | undefined;
	allocatedRevenueKopecks: bigint | null;
	listPriceSnapshotKopecks: bigint | null;
	patientName: string | null;
	abonementTitle: string | null;
	serviceCatalogItemId?: string | null | undefined;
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
	pendingClawbackIds?: readonly string[] | undefined;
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
	const refundVisitIdByPaymentId: Record<string, string> = {};
	for (const ref of refundedPaymentRows) {
		const flow = classifyPaymentFlowRecord(ref, "flow");
		if (flow.kind !== "refund" || flow.absKopecks <= 0n) continue;
		const refKop = requireSafeKopecksNumber(flow.absKopecks, "payroll.refundDeductionKop");
		if (ref.visitId) {
			refundVisitIdByPaymentId[ref.id] = ref.visitId;
		}
		refundDeductions.push({
			serviceId: ref.id,
			serviceNameRu: "Возврат пациенту по чеку",
			refundedGrossKop: refKop,
			receiptNumber: ref.fiscalReceiptNumber ?? undefined,
			reasonRu: ref.note ?? "Возврат денежных средств пациенту",
			dateIso: formatDateIsoInTimeZone(ref.paidAt || fromDate, clinicTimeZone),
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

	const abonementUsagesByVisit = new Map<string, AbonementUsageRawRow[]>();
	for (const ab of abonementUsageRows) {
		if (!ab.visitId) continue;
		const list = abonementUsagesByVisit.get(ab.visitId) ?? [];
		list.push(ab);
		abonementUsagesByVisit.set(ab.visitId, list);
	}

	const excludedTreatIds = new Set<string>();
	for (const [vId, usages] of abonementUsagesByVisit) {
		const vTreats = treatsByVisit.get(vId);
		if (!vTreats || vTreats.length === 0) continue;
		const visitPaidKop = paidKopByVisit.get(vId) ?? 0;

		const remainingByServiceId = new Map<string, number>();
		const fallbackUsages: AbonementUsageRawRow[] = [];
		for (const ab of usages) {
			const units = Math.max(1, Math.trunc(ab.unitsDeducted ?? 1));
			if (ab.serviceCatalogItemId) {
				remainingByServiceId.set(
					ab.serviceCatalogItemId,
					(remainingByServiceId.get(ab.serviceCatalogItemId) ?? 0) + units,
				);
			} else {
				fallbackUsages.push(ab);
			}
		}

		const matchedByServiceId = new Set<string>();
		for (const t of vTreats) {
			if (!t.serviceId) continue;
			const left = remainingByServiceId.get(t.serviceId) ?? 0;
			if (left > 0) {
				excludedTreatIds.add(t.id);
				matchedByServiceId.add(t.serviceId);
				remainingByServiceId.set(t.serviceId, left - 1);
			}
		}
		for (const ab of usages) {
			if (ab.serviceCatalogItemId && !matchedByServiceId.has(ab.serviceCatalogItemId)) {
				fallbackUsages.push(ab);
			}
		}

		if (fallbackUsages.length > 0) {
			for (const ab of fallbackUsages) {
				const candidates = vTreats.filter((t) => !excludedTreatIds.has(t.id) && !t.serviceId);
				if (candidates.length === 0) break;
				const abTitle = ab.abonementTitle?.trim().toLowerCase() ?? "";
				const abCode = ab.serviceCode?.trim().toLowerCase() ?? "";
				const abListKop = requireSafeKopecksNumber(
					ab.listPriceSnapshotKopecks ?? 0n,
					"payroll.abonementListPriceSnapshotKopecks",
				);
				const abAllocKop = requireSafeKopecksNumber(
					ab.allocatedRevenueKopecks ?? 0n,
					"payroll.abonementAllocatedRevenueSnapshotKopecks",
				);
				const matched =
					(abCode ? candidates.find((t) => t.code?.trim().toLowerCase() === abCode) : undefined) ??
					(abTitle
						? candidates.find((t) => {
								const tt = t.title?.trim().toLowerCase() ?? "";
								return tt.length > 0 && (tt === abTitle || tt.includes(abTitle) || abTitle.includes(tt));
							})
						: undefined) ??
					candidates.find((t) => {
						const g = getTreatmentItemGrossKopecks(t);
						return g > 0 && (g === abListKop || g === abAllocKop);
					}) ??
					(vTreats.length === 1 && candidates.length === 1 && visitPaidKop === 0 ? candidates[0] : undefined);
				if (matched) {
					excludedTreatIds.add(matched.id);
				}
			}
		}
	}

	const builderTreats = excludedTreatIds.size > 0
		? treats.filter((t) => !excludedTreatIds.has(t.id))
		: treats;

	const builderTotalGrossByVisit = excludedTreatIds.size > 0
		? (() => {
				const next = new Map<string, number>();
				for (const t of builderTreats) {
					if (!t.visitId) continue;
					next.set(t.visitId, (next.get(t.visitId) ?? 0) + getTreatmentItemGrossKopecks(t));
				}
				return next;
			})()
		: totalGrossByVisit;

	const remainingAbMatByVisit = new Map<string, number>();
	if (abonementUsagesByVisit.size > 0) {
		const keptMatByVisit = new Map<string, number>();
		for (const t of builderTreats) {
			if (!t.visitId || !abonementUsagesByVisit.has(t.visitId)) continue;
			keptMatByVisit.set(t.visitId, (keptMatByVisit.get(t.visitId) ?? 0) + (matCostByTreatmentId.get(t.id) ?? 0));
		}
		for (const vId of abonementUsagesByVisit.keys()) {
			remainingAbMatByVisit.set(vId, Math.max(0, (matCostByVisit.get(vId) ?? 0) - (keptMatByVisit.get(vId) ?? 0)));
		}
	}

	const {
		orders: builtOrders,
		completedServices: builtServices,
		unallocatedLabKop,
	} = buildPayrollServicesAndAllocateLabOrders({
		treats: builderTreats,
		appts: [...appts.map(toBuilderApptRow), ...orphanPseudoAppts],
		visitToAppt,
		totalGrossByVisit: builderTotalGrossByVisit,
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
		const abMatCostKop = ab.visitId
			? (() => {
					const avail = Math.max(0, remainingAbMatByVisit.get(ab.visitId) ?? 0);
					remainingAbMatByVisit.set(ab.visitId, 0);
					return avail;
				})()
			: 0;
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
	const pendingClawbackIds = raw.pendingClawbackIds ? [...raw.pendingClawbackIds] : [];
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
		pendingClawbackIds,
		cumulativeYtdGrossKop,
		refundVisitIdByPaymentId,
	};
}

export interface ComputedDoctorOrderBreakdownItem {
	readonly orderId: string;
	readonly grossKop: number;
	readonly netBaseKop: number;
	readonly earnedKop: number;
	readonly effectivePaidKop: number;
	readonly refundedGrossKop: number;
	readonly stornoCommissionKop: number;
	readonly commissionPercent: number;
}

export interface DoctorOrdersBreakdownResult {
	readonly byOrderId: Map<string, ComputedDoctorOrderBreakdownItem>;
	readonly unmatchedRefundGrossKop: number;
	readonly unmatchedStornoCommissionKop: number;
}

/**
 * SSOT item-level breakdown for doctor wallet (`doctorMyEarningsHandler`) matching
 * `calculateDoctorPeriodPayroll` 1:1 (including partial/full refund deductions and stornos).
 * Allocates each period refund and its exact `stornoCommissionKop` across the matching visit's
 * orders with BigInt Hamilton rounding so `grossKop`, `netBaseKop`, `effectivePaidKop`, and
 * `earnedKop` reflect refunds instead of hardcoding `refundKop: 0`.
 */
export function buildDoctorOrderEarningsBreakdown(params: {
	readonly orders: readonly PayrollOrderDto[];
	readonly stornoItems: readonly DoctorPayrollStornoLineItem[];
	readonly refundVisitIdByPaymentId?: Readonly<Record<string, string>> | undefined;
	readonly identSalaryModel: IdentSalaryModel;
	readonly cashAdvancePolicy: CashAdvanceAllocationPolicy;
	readonly payoutModel: "percentage" | "chair_rental";
	readonly resolveCommissionPercent: (
		category: string,
		serviceName?: string,
		serviceCode?: string,
	) => number;
}): DoctorOrdersBreakdownResult {
	const {
		orders,
		stornoItems,
		refundVisitIdByPaymentId,
		identSalaryModel,
		cashAdvancePolicy,
		payoutModel,
		resolveCommissionPercent,
	} = params;

	const ordersByVisit = new Map<string, PayrollOrderDto[]>();
	for (const ord of orders) {
		if (!ord.visitId) continue;
		const list = ordersByVisit.get(ord.visitId);
		if (list) {
			list.push(ord);
		} else {
			ordersByVisit.set(ord.visitId, [ord]);
		}
	}

	const allocatedRefundByOrderId = new Map<string, bigint>();
	const allocatedStornoByOrderId = new Map<string, bigint>();
	let unmatchedRefundBig = 0n;
	let unmatchedStornoBig = 0n;

	for (const storno of stornoItems) {
		const refKop = BigInt(Math.max(0, Math.trunc(storno.refundedGrossKop)));
		const stornoKop = BigInt(Math.max(0, Math.trunc(storno.stornoCommissionKop)));
		const visitId = storno.serviceId ? refundVisitIdByPaymentId?.[storno.serviceId] : undefined;
		const visitOrders = visitId ? ordersByVisit.get(visitId) : undefined;
		if (!visitOrders || visitOrders.length === 0) {
			unmatchedRefundBig += refKop;
			unmatchedStornoBig += stornoKop;
			continue;
		}

		const weights = visitOrders.map((ord) => {
			const remainingPaid =
				BigInt(Math.max(0, Math.trunc(ord.paidKopecks))) -
				(allocatedRefundByOrderId.get(ord.id) ?? 0n);
			return remainingPaid > 0n ? remainingPaid : 0n;
		});
		const totalRemainingPaid = weights.reduce((sum, w) => sum + w, 0n);
		if (totalRemainingPaid <= 0n) {
			unmatchedRefundBig += refKop;
			unmatchedStornoBig += stornoKop;
			continue;
		}

		const cappedRefKop = refKop <= totalRemainingPaid ? refKop : totalRemainingPaid;
		const refOverflow = refKop - cappedRefKop;
		const refParts = allocateHamiltonBigInt(cappedRefKop, weights);
		const stornoParts = allocateHamiltonBigInt(stornoKop, weights);

		for (let i = 0; i < visitOrders.length; i += 1) {
			const ord = visitOrders[i];
			if (!ord) continue;
			const refPart = refParts[i] ?? 0n;
			const stornoPart = stornoParts[i] ?? 0n;
			if (refPart > 0n) {
				allocatedRefundByOrderId.set(ord.id, (allocatedRefundByOrderId.get(ord.id) ?? 0n) + refPart);
			}
			if (stornoPart > 0n) {
				allocatedStornoByOrderId.set(ord.id, (allocatedStornoByOrderId.get(ord.id) ?? 0n) + stornoPart);
			}
		}
		if (refOverflow > 0n) {
			unmatchedRefundBig += refOverflow;
		}
	}

	const byOrderId = new Map<string, ComputedDoctorOrderBreakdownItem>();
	for (const ord of orders) {
		const itemCommPercent = resolveCommissionPercent(ord.category, ord.serviceNameRu, ord.serviceCode);
		const svcItem: DoctorCompletedServiceItem = {
			id: ord.id,
			dateIso: ord.dateIso,
			patientName: ord.patientName,
			medicalCardNumber: ord.medicalCardNumber,
			serviceNameRu: ord.serviceNameRu,
			category: (ord.category as DoctorCompletedServiceItem["category"]) || "therapy",
			grossRevenueKop: ord.grossKopecks,
			...(ord.listPriceKopecks !== undefined ? { listPriceKop: ord.listPriceKopecks } : {}),
			...(ord.discountKopecks !== undefined ? { discountKop: ord.discountKopecks } : {}),
			...(ord.salaryPriceKopecks !== undefined ? { salaryPriceKop: ord.salaryPriceKopecks } : {}),
			labCostKop: ord.labCostKopecks,
			materialCostKop: ord.materialCostKopecks,
			isPaid: ord.isPaid54Fz || ord.paidKopecks > 0,
			paidAmountKop: ord.paidKopecks,
			actuallyPaidGrossKop: ord.paidKopecks,
		};
		const rawPaidKop = Math.max(0, Math.trunc(ord.paidKopecks || 0));
		const refundedGrossKop = requireSafeKopecksNumber(
			allocatedRefundByOrderId.get(ord.id) ?? 0n,
			"payroll.orderRefundedGrossKop",
		);
		const stornoCommissionKop = requireSafeKopecksNumber(
			allocatedStornoByOrderId.get(ord.id) ?? 0n,
			"payroll.orderStornoCommissionKop",
		);
		const basis = resolveIdentItemBasis(svcItem, identSalaryModel, cashAdvancePolicy);
		if (!basis.shouldInclude) {
			byOrderId.set(ord.id, {
				orderId: ord.id,
				grossKop: ord.grossKopecks,
				netBaseKop: 0,
				earnedKop: 0,
				effectivePaidKop: Math.max(0, rawPaidKop - refundedGrossKop),
				refundedGrossKop,
				stornoCommissionKop,
				commissionPercent: itemCommPercent,
			});
			continue;
		}

		const preRefundGrossKop = computeEffectiveDoctorBaseAfterRefund({
			item: svcItem,
			identSalaryModel,
			cashAdvancePolicy,
			salaryPriceKop: basis.salaryBaseConfiguredKop,
			actualPaidKop: basis.actualPaidKop,
			refundKop: 0,
		});
		const preRefundNetBaseKop = ord.category === "retail_hygiene"
			? preRefundGrossKop
			: Math.max(0, preRefundGrossKop - ord.labCostKopecks - ord.materialCostKopecks);
		const preRefundEarnedKop = payoutModel === "chair_rental"
			? preRefundNetBaseKop
			: percentageOfKopecks(preRefundNetBaseKop as Kopecks, basisPointsFromPercent(itemCommPercent));

		const effectiveGrossKop = computeEffectiveDoctorBaseAfterRefund({
			item: svcItem,
			identSalaryModel,
			cashAdvancePolicy,
			salaryPriceKop: basis.salaryBaseConfiguredKop,
			actualPaidKop: basis.actualPaidKop,
			refundKop: refundedGrossKop,
		});
		const netBaseKop = ord.category === "retail_hygiene"
			? effectiveGrossKop
			: Math.max(0, effectiveGrossKop - ord.labCostKopecks - ord.materialCostKopecks);
		const rawEarnedKop = preRefundEarnedKop - stornoCommissionKop;
		if (rawEarnedKop < 0) {
			unmatchedStornoBig += BigInt(-rawEarnedKop);
		}
		const earnedKop = Math.max(0, rawEarnedKop);
		const effectivePaidKop = Math.max(0, rawPaidKop - refundedGrossKop);

		byOrderId.set(ord.id, {
			orderId: ord.id,
			grossKop: effectiveGrossKop,
			netBaseKop,
			earnedKop,
			effectivePaidKop,
			refundedGrossKop,
			stornoCommissionKop,
			commissionPercent: itemCommPercent,
		});
	}

	return {
		byOrderId,
		unmatchedRefundGrossKop: requireSafeKopecksNumber(unmatchedRefundBig, "payroll.unmatchedRefundGrossKop"),
		unmatchedStornoCommissionKop: requireSafeKopecksNumber(unmatchedStornoBig, "payroll.unmatchedStornoCommissionKop"),
	};
}
