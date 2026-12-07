import {
	rublesToKopecks,
	type CashBoxKind,
	type ManagerialPnlReport,
} from "@dental/shared";
import type { DenteWaterfallStep } from "../../../ui/charts";

export type ManagerialPnlReportPayload = ManagerialPnlReport & {
	readonly netRevenueKopecks?: number | undefined;
	readonly grossInflowKopecks?: number | undefined;
	readonly refundTotalKopecks?: number | undefined;
	readonly operatingExpensesKopecks?: number | undefined;
};

export interface PnlDepartmentKopecksRow {
	readonly department: ManagerialPnlReport["departmentRevenue"][number]["department"];
	readonly titleRu: string;
	readonly revenueKopecks: number;
	readonly sharePct: number;
	readonly servicesCount: number;
	readonly averageBillKopecks: number;
	readonly directCostsKopecks: number;
	readonly marginKopecks: number;
	readonly marginPct: number;
}

export interface PnlCashBoxKopecksRow {
	readonly boxId: string;
	readonly boxName: string;
	readonly boxType: CashBoxKind;
	readonly boxTypeLabelRu: string;
	readonly revenueKopecks: number;
	readonly sharePct: number;
	readonly paymentsCount: number;
}

const CASH_BOX_TYPE_LABELS_RU: Readonly<Record<CashBoxKind, string>> = {
	main: "Основная касса (наличные)",
	extra: "Дополнительная касса",
	cashless: "Безналичный расчёт",
	dms: "Расчёты по ДМС",
	account: "Расчётный счёт",
	expenses: "Касса расходов",
};

const PNL_ALLOWED_ROLES: ReadonlySet<string> = new Set([
	"owner",
	"manager",
	"accountant",
	"head_doctor",
]);

/**
 * Mandate 8n: RBAC access guard for clinic-wide Managerial P&L.
 * Denies reception/administrator/assistant/multi-chair doctors to protect commercial secrecy.
 */
export function canAccessManagerialPnl(
	selectedWorkspaceRole: string | null | undefined,
	clinicMode?: string | null,
): boolean {
	if (!selectedWorkspaceRole) return false;
	if (PNL_ALLOWED_ROLES.has(selectedWorkspaceRole)) return true;
	if (
		selectedWorkspaceRole === "doctor" &&
		(clinicMode === "solo_doctor" || clinicMode === "one_chair")
	) {
		return true;
	}
	return false;
}

const CASH_BOX_TYPE_LABELS_MAP = new Map<string, string>(
	Object.entries(CASH_BOX_TYPE_LABELS_RU),
);

/**
 * Converts internal CashBoxKind enum into clean clinical Russian label (Mandate 8x / 8zg).
 */
export function resolveCashBoxTypeLabel(boxType: CashBoxKind | string | undefined): string {
	if (!boxType) return "Прочий счёт";
	return CASH_BOX_TYPE_LABELS_MAP.get(boxType) ?? "Прочий счёт";
}

export function resolveReportGrossRevenueKopecks(report: ManagerialPnlReportPayload): number {
	if (typeof report.netRevenueKopecks === "number" && Number.isFinite(report.netRevenueKopecks)) {
		return Math.round(report.netRevenueKopecks);
	}
	return rublesToKopecks(report.grossRevenueRub);
}

/**
 * Builds canonical 7-stage P&L Waterfall steps strictly in integer kopecks (Mandate 8bm).
 */
export function buildPnlWaterfallSteps(
	report: ManagerialPnlReportPayload,
): readonly DenteWaterfallStep[] {
	const grossRevenueKopecks = rublesToKopecks(report.grossRevenueRub);
	const totalCogsKopecks = rublesToKopecks(report.totalCogsRub);
	const grossProfitKopecks = rublesToKopecks(report.grossProfitRub);
	const totalOpexKopecks = rublesToKopecks(report.totalOpexRub);
	const ebitdaKopecks = rublesToKopecks(report.ebitdaRub);
	const taxesKopecks = rublesToKopecks(report.taxesRub);
	const netProfitKopecks = rublesToKopecks(report.netProfitRub);

	return [
		{
			key: "revenue",
			label: "Выручка",
			kind: "inflow",
			valueKopecks: grossRevenueKopecks,
		},
		{
			key: "cogs",
			label: "Себест.",
			kind: "outflow",
			valueKopecks: totalCogsKopecks,
		},
		{
			key: "gross_profit",
			label: "Вал. пр.",
			kind: "subtotal",
			valueKopecks: grossProfitKopecks,
		},
		{
			key: "opex",
			label: "Расходы",
			kind: "outflow",
			valueKopecks: totalOpexKopecks,
		},
		{
			key: "ebitda",
			label: "EBITDA",
			kind: "subtotal",
			valueKopecks: ebitdaKopecks,
		},
		{
			key: "taxes",
			label: "Налоги",
			kind: "outflow",
			valueKopecks: taxesKopecks,
		},
		{
			key: "net_profit",
			label: "Прибыль",
			kind: "result",
			valueKopecks: netProfitKopecks,
		},
	];
}

export function buildPnlDepartmentKopecksRows(
	report: ManagerialPnlReportPayload,
): readonly PnlDepartmentKopecksRow[] {
	return report.departmentRevenue.map((dept) => ({
		department: dept.department,
		titleRu: dept.titleRu,
		revenueKopecks: rublesToKopecks(dept.revenueRub),
		sharePct: dept.sharePct,
		servicesCount: dept.servicesCount,
		averageBillKopecks: rublesToKopecks(dept.averageBillRub),
		directCostsKopecks: rublesToKopecks(dept.directCostsRub),
		marginKopecks: rublesToKopecks(dept.marginRub),
		marginPct: dept.marginPct,
	}));
}

export function buildPnlCashBoxKopecksRows(
	report: ManagerialPnlReportPayload,
): readonly PnlCashBoxKopecksRow[] {
	return report.cashBoxRevenue.map((box) => ({
		boxId: box.boxId,
		boxName: box.boxName,
		boxType: box.boxType,
		boxTypeLabelRu: resolveCashBoxTypeLabel(box.boxType),
		revenueKopecks: rublesToKopecks(box.revenueRub),
		sharePct: box.sharePct,
		paymentsCount: box.paymentsCount,
	}));
}
