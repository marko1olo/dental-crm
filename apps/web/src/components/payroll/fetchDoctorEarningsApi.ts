/**
 * fetchDoctorEarningsApi.ts — Клиентский адаптер выборки начислений врача через SSOT /api/v1/payroll/calculations.
 */

import { z } from "zod";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import type { SettlementStatementPayload } from "./closeSettlementPeriodApi";
import type { DoctorCompletedServiceItem } from "./staffPayrollEngine";

export interface FetchDoctorEarningsParams {
	readonly doctorId: string;
	readonly periodStart: string;
	readonly periodEnd: string;
	readonly payoutModel: string;
	readonly chairRentalRub: number;
	readonly advanceRub: number;
	readonly taxRegime: string;
	readonly commissionPercent?: number | undefined;
}

export interface FetchDoctorEarningsWithStatusResult {
	readonly services: DoctorCompletedServiceItem[];
	readonly isPeriodClosed: boolean;
	readonly settlementStatement: SettlementStatementPayload | null;
}

const VALID_CATEGORIES = new Set<DoctorCompletedServiceItem["category"]>([
	"therapy",
	"orthopedics",
	"surgery",
	"orthodontics",
	"hygiene",
	"retail_hygiene",
	"pediatric",
]);

const payrollOrderDtoSchema = z.object({
	id: z.string(),
	dateIso: z.string(),
	patientName: z.string().optional(),
	medicalCardNumber: z.string().optional(),
	serviceNameRu: z.string().optional(),
	category: z.string().optional(),
	grossKopecks: z.number(),
	labCostKopecks: z.number().optional().transform((v) => v ?? 0),
	materialCostKopecks: z.number().optional().transform((v) => v ?? 0),
	doctorId: z.string().optional(),
	isPaid54Fz: z.boolean().optional().transform((v) => Boolean(v)),
});

const settlementSummarySchema = z.object({
	id: z.string(),
	period: z.string(),
	isFinalized: z.boolean(),
	paidAt: z.string().nullable().optional(),
	grossRevenueRub: z.number(),
	netPayoutRub: z.number(),
	createdAt: z.string(),
});

const fetchCalculationsResponseSchema = z.object({
	orders: z.array(payrollOrderDtoSchema).optional(),
	closedPeriods: z.array(z.unknown()).optional(),
	summary: settlementSummarySchema.nullable().optional(),
});

function resolveCategory(raw: string | undefined): DoctorCompletedServiceItem["category"] {
	if (raw && VALID_CATEGORIES.has(raw as DoctorCompletedServiceItem["category"])) {
		return raw as DoctorCompletedServiceItem["category"];
	}
	return "therapy";
}

export async function fetchPayrollCalculationsRawRequest(
	query: URLSearchParams | Readonly<Record<string, string>>,
	options?: {
		readonly headers?: Readonly<Record<string, string>> | undefined;
		readonly signal?: AbortSignal | undefined;
	},
): Promise<Response> {
	const params = query instanceof URLSearchParams ? query : new URLSearchParams(query);
	return fetch(`/api/v1/payroll/calculations?${params.toString()}`, {
		headers: getDenteAuthHeaders(options?.headers ? { ...options.headers } : {}),
		...(options?.signal ? { signal: options.signal } : {}),
	});
}

export async function fetchDoctorEarningsWithStatusApi(
	params: FetchDoctorEarningsParams,
): Promise<FetchDoctorEarningsWithStatusResult> {
	const queryObj: Record<string, string> = {
		doctorId: params.doctorId,
		from: params.periodStart,
		to: params.periodEnd,
		payoutModel: params.payoutModel,
		chairRentalRub: String(params.chairRentalRub),
		advanceRub: String(params.advanceRub),
		taxRegime: params.taxRegime,
	};
	if (params.commissionPercent !== undefined) {
		queryObj.commissionPercent = String(params.commissionPercent);
	}

	const res = await fetchPayrollCalculationsRawRequest(queryObj);
	const data = await parseJsonEnvelope(
		res,
		fetchCalculationsResponseSchema,
		"Ошибка загрузки расчёта начислений врача",
	);

	const mapped: DoctorCompletedServiceItem[] = (data.orders ?? []).map((ord) => ({
		id: ord.id,
		dateIso: ord.dateIso,
		patientName: ord.patientName?.trim() ?? "",
		medicalCardNumber: ord.medicalCardNumber || "—",
		serviceNameRu: ord.serviceNameRu || "Стоматологическая процедура",
		category: resolveCategory(ord.category),
		grossRevenueKop: ord.grossKopecks,
		labCostKop: ord.labCostKopecks,
		materialCostKop: ord.materialCostKopecks,
		doctorId: ord.doctorId || params.doctorId,
		performerId: ord.doctorId || params.doctorId,
		isPaid: ord.isPaid54Fz,
		paidAmountKop: ord.isPaid54Fz ? ord.grossKopecks : 0,
	}));

	const isPeriodClosed = Array.isArray(data.closedPeriods) && data.closedPeriods.length > 0;
	return {
		services: mapped,
		isPeriodClosed,
		settlementStatement: data.summary ?? null,
	};
}

export async function fetchDoctorEarningsApi(
	params: FetchDoctorEarningsParams,
): Promise<DoctorCompletedServiceItem[]> {
	const res = await fetchDoctorEarningsWithStatusApi(params);
	return res.services;
}
