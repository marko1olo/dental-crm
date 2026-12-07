/**
 * apps/web/src/components/analytics/ExecutiveDashboard.tsx
 *
 * Главный пульт руководителя DENTE CRM (SSOT Оркестратор).
 *
 * ОБЪЕДИНЯЕТ 3 КАНОНИЧЕСКИХ ЭКРАНА БЕЗ МИКРО-ШРЕДЕРА:
 * 1. ExecutiveFinancialSummary — Финансовый пульт клиники и типы оплат
 * 2. DoctorPayrollReport — Ведомость начисления зарплаты врачам (Net Revenue)
 * 3. ChairOccupancyReport — Загрузка кресел и свободные окна
 *
 * Полное соответствие Apple HIG, отсутствие слоёного пирога, единый дизайн-код.
 */

import React, { lazy, Suspense, useCallback, useState } from "react";
import {
	Armchair,
	Building2,
	Calculator,
	CreditCard,
	Download,
	Printer,
	Repeat,
	Users,
	Wallet,
} from "lucide-react";
import { canViewAllDoctorPayrolls, canViewFinancialReports } from "@dental/shared";
import { z } from "zod";
import { ChairOccupancyReport } from "./ChairOccupancyReport";
import { DoctorPayrollReport } from "./DoctorPayrollReport";
import { ExecutiveFinancialSummary } from "./ExecutiveFinancialSummary";
import { ExecutiveReceivablesPanel } from "./ExecutiveReceivablesPanel";
import { RebookingConversionPanel } from "./RebookingConversionPanel";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { showToast } from "../GlobalToast";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi";
import { DenteButton, DenteSegmented, type DenteSegmentedOption } from "../ui";
import {
	generateManagerReportsCsv,
	type ManagerReportsDataBundle,
	triggerCsvDownload,
} from "./analyticsCsvUtils";
import {
	CANONICAL_PERIOD_OPTIONS,
	type ExecutiveDashboardProps,
	type MobileAnalyticsPeriod,
} from "./executiveTypes";

const ManagerialPnlDashboardModal = lazy(() =>
	import("../finance/pnl/ManagerialPnlDashboardModal").then((m) => ({
		default: m.ManagerialPnlDashboardModal,
	})),
);

const NetworkHqDashboardTab = lazy(() =>
	import("../../features/network-hq/NetworkHqDashboardTab").then((m) => ({
		default: m.NetworkHqDashboardTab,
	})),
);

export { CANONICAL_PERIOD_OPTIONS };
export type { ExecutiveDashboardProps, MobileAnalyticsPeriod };

export type ExecutiveActiveTab =
	| "financial"
	| "payroll"
	| "chairs"
	| "rebooking"
	| "receivables"
	| "network_hq";

export function resolveExecutiveDashboardVisibility(params: {
	readonly clinicMode: ReturnType<typeof useSettingsStore.getState>["clinicMode"] | string;
	readonly selectedWorkspaceRole: string;
	readonly hasPayrollModule: boolean;
	readonly hasMultipleChairs: boolean;
}) {
	const isSoloDoctor = params.clinicMode === "solo_doctor";
	const showPayrollTab =
		params.hasPayrollModule &&
		!isSoloDoctor &&
		canViewAllDoctorPayrolls(params.selectedWorkspaceRole);
	const showChairsTab = !isSoloDoctor || params.hasMultipleChairs;
	const showPnlButton =
		canViewFinancialReports(params.selectedWorkspaceRole) ||
		(params.selectedWorkspaceRole === "doctor" && (isSoloDoctor || params.clinicMode === "one_chair"));
	return { isSoloDoctor, showPayrollTab, showChairsTab, showPnlButton };
}

const exportSummaryEnvelopeSchema = z.object({
	period: z.object({ from: z.string().optional(), to: z.string().optional() }).optional(),
	revenue: z.unknown().optional(),
	appointments: z.unknown().optional(),
	doctors: z.unknown().optional(),
	chairs: z.unknown().optional(),
});

export const ExecutiveDashboard: React.FC<ExecutiveDashboardProps> = (props) => {
	const {
		period = "month",
		initialTab,
		onPeriodChange,
		onNavigateToSection,
		onOpenFinancialAnalytics,
	} = props;

	const { hasPayrollModule, hasMultipleChairs } = useWorkspaceProfile();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const { isSoloDoctor, isMultiBranch, canViewExecutiveHq } = useActiveBranchContext();
	const showNetworkHqTab = !isSoloDoctor && isMultiBranch && canViewExecutiveHq;
	const { showPayrollTab, showChairsTab, showPnlButton } = resolveExecutiveDashboardVisibility({
		clinicMode,
		selectedWorkspaceRole,
		hasPayrollModule,
		hasMultipleChairs,
	});

	const [activeTab, setActiveTab] = useState<ExecutiveActiveTab>(() => {
		if (initialTab && (initialTab !== "payroll" || showPayrollTab)) return initialTab;
		if (typeof window !== "undefined") {
			const savedTab =
				(typeof sessionStorage !== "undefined" ? sessionStorage.getItem("dente_executive_tab") : null) ||
				(typeof localStorage !== "undefined" ? localStorage.getItem("dente_executive_tab") : null);
			if (
				(savedTab === "payroll" && showPayrollTab) ||
				(savedTab === "chairs" && showChairsTab) ||
				(savedTab === "network_hq" && showNetworkHqTab) ||
				savedTab === "financial" ||
				savedTab === "rebooking" ||
				savedTab === "receivables"
			) {
				return savedTab;
			}
			const h = window.location.hash.toLowerCase();
			const s = window.location.search.toLowerCase();
			if (h.includes("network_hq") || s.includes("network_hq")) {
				return "network_hq";
			}
			if (
				showPayrollTab &&
				(h.includes("payroll") ||
					s.includes("payroll") ||
					h.includes("payout") ||
					s.includes("payout") ||
					h.includes("salary") ||
					s.includes("salary"))
			) {
				return "payroll";
			}
			if (showChairsTab && (h.includes("chairs") || s.includes("chairs"))) {
				return "chairs";
			}
			if (h.includes("rebooking") || s.includes("rebooking") || h.includes("retention") || s.includes("retention")) {
				return "rebooking";
			}
			if (h.includes("receivables") || s.includes("receivables") || h.includes("debt")) {
				return "receivables";
			}
		}
		return "financial";
	});
	const [currentPeriod, setCurrentPeriod] = useState<string>(period);
	const [isPnlModalOpen, setIsPnlModalOpen] = useState(false);

	const handlePeriodSelect = useCallback(
		(p: string) => {
			setCurrentPeriod(p);
			if (onPeriodChange) onPeriodChange(p as MobileAnalyticsPeriod);
		},
		[onPeriodChange],
	);

	const handlePrint = useCallback(() => {
		if (typeof window !== "undefined") window.print();
	}, []);

	const handleExportCsv = useCallback(async () => {
		try {
			const [sumRes, recRes, svcRes] = await Promise.all([
				fetch(`/api/reports/summary?period=${encodeURIComponent(currentPeriod)}`, {
					headers: denteClinicalReadHeaders(),
				}),
				fetch("/api/reports/receivables", {
					headers: denteClinicalReadHeaders(),
				}),
				fetch(`/api/reports/services?period=${encodeURIComponent(currentPeriod)}`, {
					headers: denteClinicalReadHeaders(),
				}),
			]);

			const unwrapJson = async (res: Response): Promise<unknown> => {
				if (!res.ok) return null;
				return parseJsonEnvelope(
					res,
					(u): u is unknown => u !== undefined,
					"Ошибка разбора отчёта руководителя",
				);
			};

			const [sumPayload, recPayload, svcPayload] = await Promise.all([
				unwrapJson(sumRes),
				unwrapJson(recRes),
				unwrapJson(svcRes),
			]);

			const parsedSum = exportSummaryEnvelopeSchema.safeParse(sumPayload);
			const todayIso = new Date().toISOString().slice(0, 10);
			const fromIso = parsedSum.success && parsedSum.data.period?.from
				? parsedSum.data.period.from.slice(0, 10)
				: todayIso;
			const toIso = parsedSum.success && parsedSum.data.period?.to
				? parsedSum.data.period.to.slice(0, 10)
				: todayIso;

			const bundle: ManagerReportsDataBundle = {
				period: { from: fromIso, to: toIso },
				summary: (parsedSum.success ? parsedSum.data : null) as ManagerReportsDataBundle["summary"],
				services: (svcPayload ?? null) as ManagerReportsDataBundle["services"],
				receivables: (recPayload ?? null) as ManagerReportsDataBundle["receivables"],
				scheduleLoad: null,
			};
			const csv = generateManagerReportsCsv(bundle);
			const filename = `DENTE_Analytics_${fromIso}_${toIso}.csv`;
			triggerCsvDownload(csv, filename);
			showToast(`Сводный отчёт (${filename}) выгружен в CSV`, "success");
		} catch (err) {
			clientLogger.warn("CSV export failed in ExecutiveDashboard", {
				module: "ExecutiveDashboard",
				error: err instanceof Error ? err.message : String(err),
			});
			showToast("Не удалось выгрузить сводный отчёт в CSV", "error");
		}
	}, [currentPeriod]);

	const tabOptions: DenteSegmentedOption<ExecutiveActiveTab>[] = [
		{
			value: "financial",
			label: "Финансовый пульт",
			shortLabel: "Финансы",
			icon: <CreditCard className="w-4 h-4" />,
			testId: "executive-tab-financial",
		},
		...(showPayrollTab
			? [
					{
						value: "payroll" as const,
						label: "Зарплаты врачей (Net)",
						shortLabel: "Зарплаты",
						icon: <Users className="w-4 h-4" />,
						testId: "executive-tab-payroll",
					},
				]
			: []),
		...(showChairsTab
			? [
					{
						value: "chairs" as const,
						label: "Загрузка кресел",
						shortLabel: "Кресла",
						icon: <Armchair className="w-4 h-4" />,
						testId: "executive-tab-chairs",
					},
				]
			: []),
		{
			value: "rebooking",
			label: "Повторная запись",
			shortLabel: "Повторы",
			icon: <Repeat className="w-4 h-4" />,
			testId: "executive-tab-rebooking",
		},
		{
			value: "receivables",
			label: "Дебиторка и авансы",
			shortLabel: "Дебиторка",
			icon: <Wallet className="w-4 h-4" />,
			testId: "executive-tab-receivables",
		},
		...(showNetworkHqTab
			? [
					{
						value: "network_hq" as const,
						label: "Сеть филиалов (HQ)",
						shortLabel: "Сеть HQ",
						icon: <Building2 className="w-4 h-4" />,
						testId: "executive-tab-network-hq",
					},
				]
			: []),
	];

	return (
		<div
			className="executive-dashboard-container space-y-4"
			data-testid="executive-dashboard-root"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 p-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm max-w-full">
				<DenteSegmented
					options={tabOptions}
					value={activeTab}
					onChange={setActiveTab}
					size="sm"
					ariaLabel="Вкладки финансового пульта"
					className="max-sm:flex-wrap max-sm:overflow-visible max-sm:w-full"
				/>

				<div className="flex items-center justify-end gap-2 shrink-0 ml-auto">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void handleExportCsv()}
						data-testid="executive-export-csv-btn"
						clinicalAutonomy
						leftIcon={<Download className="w-3.5 h-3.5" />}
						title="Выгрузить сводный отчёт в CSV (Excel)"
					>
						<span className="hidden sm:inline">CSV</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handlePrint}
						clinicalAutonomy
						leftIcon={<Printer className="w-3.5 h-3.5" />}
						title="Распечатать отчёт"
					>
						<span className="hidden sm:inline">Печать</span>
					</DenteButton>

					{showPnlButton && (
						<DenteButton
							variant="primary"
							size="sm"
							clinicalAutonomy
							leftIcon={<Calculator className="w-3.5 h-3.5" />}
							onClick={() => {
								if (onOpenFinancialAnalytics) onOpenFinancialAnalytics();
								else if (onNavigateToSection) onNavigateToSection("financial_analytics");
								else setIsPnlModalOpen(true);
							}}
						>
							<span>Отчёт о прибыли</span>
						</DenteButton>
					)}
				</div>
			</div>

			{/* Контент активного экрана */}
			<div className="executive-active-view-wrapper min-h-[400px]">
				{activeTab === "financial" && (
					<ExecutiveFinancialSummary
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
					/>
				)}

				{activeTab === "payroll" && (
					<DoctorPayrollReport
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						onPrint={handlePrint}
					/>
				)}

				{activeTab === "chairs" && (
					<ChairOccupancyReport
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
					/>
				)}

				{activeTab === "rebooking" && (
					<RebookingConversionPanel
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						onPrint={handlePrint}
					/>
				)}

				{activeTab === "receivables" && (
					<ExecutiveReceivablesPanel period={currentPeriod} />
				)}

				{activeTab === "network_hq" && showNetworkHqTab && (
					<Suspense fallback={null}>
						<NetworkHqDashboardTab />
					</Suspense>
				)}
			</div>

			{isPnlModalOpen && (
				<Suspense fallback={null}>
					<ManagerialPnlDashboardModal
						isOpen={isPnlModalOpen}
						onClose={() => setIsPnlModalOpen(false)}
					/>
				</Suspense>
			)}
		</div>
	);
};
