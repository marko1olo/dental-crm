/**
 * payrollDatasetAssembly.ts — ЧИСТАЯ сборка датасета зарплаты врача из сырых строк БД.
 *
 * Почему отдельный модуль: фикс N+1 пакетного закрытия (payrollSettlementHandlers.ts,
 * ветка doctorId="all") заменяет per-doctor выборку батч-IN запросами. Чтобы семантика
 * результатов осталась 1:1, сборка датасета из сырых строк вынесена сюда в единственном
 * экземпляре: и per-doctor путь (fetchDoctorPayrollDataset), и батч-путь
 * (fetchDoctorPayrollDatasetBatch) кормят эту функцию одинаковыми сырыми строками —
 * расхождение копеек исключено по построению.
 *
 * Вход — сырые строки запросов из payrollDatasetQuery.ts (те же SELECT-формы).
 * Внутри — только чистые вычисления: классификация платежей, распределение ЗТЛ,
 * пропорциональное распределение материалов, абонемент-строки. Никаких обращений к БД.
 */

import { type DoctorCompletedServiceItem, type DoctorRefundDeductionItem, classifyPaymentFlowRecord, multiplyKopecksFractional } from "@dental/shared";
import {
	type DoctorPayrollDatasetResult,
	formatDateIsoInTimeZone,
	getTreatmentItemGrossKopecks,
	type PayrollOrderDto,
	parseClosedPeriodRange,
} from "./payrollTypesAndQueries.js";
import {
	buildPayrollServicesAndAllocateLabOrders,
	type PayrollAppointmentRow,
	type TrackedDoctorLabOrder,
} from "./payrollLabAllocation.js";

/** Сырая строка выборки возвратов (payments + период возврата). */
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

/** Сырая строка сиротского визита (appointment_id IS NULL) — якорь врача. */
export interface OrphanAnchorVisitRawRow {
	visitId: string;
	visitStart: Date | null;
	/** visits.patient_id NOT NULL — врач-якорь всегда известен. */
	patientId: string;
	patientName: string | null;
	cardNumber: string;
}

/** Сырая строка приёма датасета. */
export interface ApptRawRow {
	id: string;
	patientId: string | null;
	status: string | null;
	startsAt: Date;
	patientName: string | null;
	cardNumber: string;
}

/** Сырая строка визитов, привязанных к приёмам. */
export interface ClinicVisitRawRow {
	id: string;
	appointmentId: string | null;
}

/** Сырая строка оплаченных платежей по visitId. */
export interface PaidVisitRawRow {
	resolvedVisitId: string | null;
	status: string;
	amountKopecks: bigint;
	fiscalReceiptNumber: string | null;
	fiscalReceipt: unknown;
}

/** Сырая строка treatment_items с каталогом. */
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

/** Сырая строка прайс-листных правил начислений. */
export interface PricelistRuleRawRow {
	serviceCode: string | null;
	serviceName: string | null;
	doctorPayrollPercent: string | number | null;
	doctorPayrollKopecks: bigint | string | number | null;
}

/** Сырая строка ЗТЛ-заказа врача. */
export interface LabOrderRawRow {
	id: string;
	/** lab_orders.patient_id NOT NULL. */
	patientId: string;
	toothFdi: string | null;
	appointmentId: string | null;
	treatmentPlanId: string | null;
	labCostKopecks: bigint | null;
	completedAt: Date | null;
	createdAt: Date;
}

/** Сырая строка закрытой ведомости (для защиты от повторного списания ЗТЛ и переноса долга). */
export interface ClosedStatementRawRow {
	period: string;
	netPayoutKopecks: bigint | null;
	negativeCarryOverKopecks: bigint | null;
	createdAt: Date;
}

/** Сырая строка складского списания по визиту. */
export interface InvDeductionRawRow {
	visitId: string | null;
	transactionType: string;
	unitCostKopecks: bigint | string | null;
	qty: string | number | null;
	quantityChanged: string | number | null;
	isOverhead: boolean | null;
}

/** Сырая строка списания абонемента за период. */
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

/** Сырые строки одного врача после батч-выборки (или per-doctor запросов). */
export interface DoctorPayrollRawRows {
	shiftsCount: number;
	/** appointmentId кассовых поступлений периода (cash method) — вход в WHERE приёмов. */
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
}

/**
 * C3/S13-2: строка выборки приёмов (drizzle-тип со статусом-enum) -> строка билдера
 * (PayrollAppointmentRow). Отдельная чистая функция — обход дисперсии concat.
 */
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

/**
 * Единственная сборка DoctorPayrollDatasetResult из сырых строк. Перенесена 1:1 из
 * fetchDoctorPayrollDataset (payrollDatasetQuery.ts) без изменения порядка вычислений.
 */
export function assembleDoctorDataset(params: {
	orgId: string;
	resolvedDocId: string;
	fromStr: string;
	toStr: string;
	fromDate: Date;
	toDate: Date;
	clinicTimeZone: string;
	raw: DoctorPayrollRawRows;
}): DoctorPayrollDatasetResult {
	const { orgId, resolvedDocId, fromStr, toStr, fromDate, toDate, clinicTimeZone, raw } = params;
	const {
		shiftsCount,
		cashMethodApptIds,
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
		const refKop = Number(flow.absKopecks);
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

	// C3/S13-2: вливаем сиротские визиты в общий конвейер visitId -> treatment_items
	// -> платежи. Псевдо-приём (orphan-visit:<id>) даёт билдеру пациента и дату
	// coalesce(signed_at, created_at) вместо «Пациент»/начала периода.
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
		paidKopByVisit.set(visitId, Number(kopBig));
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

	// Защита от повторного списания ЗТЛ и учет переносимого долга по закрытым ведомостям врача
	let eligibleLabOrders = docLabOrders;
	let priorDebtCarryOverKop = 0;

	if (closedStatements.length > 0) {
		const currentMonthKey = fromStr.slice(0, 7);
		const currentExactKey = `${fromStr.slice(0, 10)}..${toStr.slice(0, 10)}`;
		const closedRanges: { start: number; end: number }[] = [];
		const sortedClosed = [...closedStatements].sort((a, b) => {
			const endA = parseClosedPeriodRange(a.period)?.end.getTime() ?? new Date(a.createdAt).getTime();
			const endB = parseClosedPeriodRange(b.period)?.end.getTime() ?? new Date(b.createdAt).getTime();
			if (endB !== endA) return endB - endA;
			return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
		});
		let foundLatestPrior = false;

		for (const cs of sortedClosed) {
			if (cs.period === currentMonthKey || cs.period === currentExactKey) {
				continue;
			}
			const parsed = parseClosedPeriodRange(cs.period);
			if (
				!foundLatestPrior &&
				parsed &&
				parsed.end.getTime() < fromDate.getTime()
			) {
				foundLatestPrior = true;
				// C3/S13-1: остаток долга — персистированный negativeCarryOverKop закрытой
				// ведомости, а не модуль netPayoutKopecks (= signedNetBalance, в который
				// уже вмешано удержание текущего периода — иначе долг вычитается дважды).
				const priorCarryKop = Number(cs.negativeCarryOverKopecks ?? 0n);
				if (priorCarryKop > 0) {
					priorDebtCarryOverKop = priorCarryKop;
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

	// Детерминированное пропорциональное распределение затрат материалов по услугам визита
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

	// C3/S13-3: абонемент-строка (isPaid: true, allocatedRevenueKopecks — реально
	// распределённая выручка) ложилась ПОВЕРХ treatment_item того же визита — визит
	// зарабатывал дважды (в т.ч. в gross_before_discount через resolveIdentItemBasis).
	// Выручку визита несет абонемент-строка; treatment_items этого визита из билдера
	// исключаются.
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
		const grossKop = Math.max(0, Math.trunc(Number(ab.allocatedRevenueKopecks ?? 0)));
		const listKop = Math.max(
			grossKop,
			Math.trunc(Number(ab.listPriceSnapshotKopecks ?? grossKop)),
		);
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
				? Number(ab.serviceSalaryPriceKopecks)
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

		builtServices.push({
			id: `abonement_usage:${ab.usageId}`,
			dateIso: formatDateIsoInTimeZone(ab.redeemedAt, clinicTimeZone),
			patientName: ab.patientName || "Пациент",
			medicalCardNumber: ab.visitId ? `V-${ab.visitId.slice(0, 6)}` : "АБ",
			serviceNameRu: `Абонемент: ${ab.abonementTitle || "Визит по пакету"}`,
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
			materialCostKop: 0,
			paymentSource: "deposit",
			isPaid: true,
			paidAmountKop: grossKop,
			actuallyPaidGrossKop: grossKop,
			doctorId: resolvedDocId,
			performerId: resolvedDocId,
		});
	}

	const orders: PayrollOrderDto[] = builtOrders;

	return {
		shiftsCount,
		orders,
		completedServices: builtServices,
		refundDeductions,
		unallocatedLabKop,
		priorDebtCarryOverKop,
	};
}
