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
import { DenteButton, DenteSegmented, DenteSelect, type DenteSegmentedOption } from "../ui";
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
	period: z.object({ from: z.string().default(""), to: z.string().default("") }).optional(),
	revenue: z
		.object({
			totalRub: z.number().default(0),
			points: z
				.array(
					z.object({
						bucket: z.string(),
						revenueRub: z.number(),
						paymentCount: z.number(),
						payingPatients: z.number(),
					}),
				)
				.default([]),
		})
		.default({ totalRub: 0, points: [] }),
	appointments: z
		.object({
			total: z.number().default(0),
			completionRate: z.number().nullable().default(null),
			noShowRate: z.number().nullable().default(null),
		})
		.default({ total: 0, completionRate: null, noShowRate: null }),
	doctors: z
		.object({
			rows: z
				.array(
					z.object({
						doctorName: z.string(),
						revenueRub: z.number(),
						appointmentsTotal: z.number(),
						appointmentsCompleted: z.number(),
						appointmentsCancelled: z.number(),
						appointmentsNoShow: z.number(),
						completionRate: z.number().nullable().default(null),
						averageTicketRub: z.number().nullable().default(null),
					}),
				)
				.default([]),
			unattributedRevenueRub: z.number().default(0),
		})
		.default({ rows: [], unattributedRevenueRub: 0 }),
	chairs: z
		.object({
			rows: z
				.array(
					z.object({
						chairName: z.string(),
						appointments: z.number(),
						bookedMinutes: z.number(),
						utilization: z.number().nullable().default(null),
					}),
				)
				.default([]),
		})
		.default({ rows: [] }),
});

const exportServicesEnvelopeSchema = z.object({
	rows: z
		.array(
			z.object({
				title: z.string(),
				quantity: z.number(),
				plannedRub: z.number(),
				averagePriceRub: z.number(),
				discountRub: z.number(),
			}),
		)
		.default([]),
	plannedTotalRub: z.number().default(0),
	discountTotalRub: z.number().default(0),
});

const exportReceivablesEnvelopeSchema = z.object({
	rows: z
		.array(
			z.object({
				patientName: z.string(),
				debtRub: z.number(),
				bucket: z.string(),
				oldestChargeAt: z.string().nullable().default(null),
			}),
		)
		.default([]),
	totalDebtRub: z.number().default(0),
	prepayments: z
		.array(
			z.object({
				patientName: z.string(),
				prepaidRub: z.number(),
			}),
		)
		.default([]),
	totalPrepaidRub: z.number().default(0),
});

function toMobileAnalyticsPeriod(p: string): MobileAnalyticsPeriod {
	switch (p) {
		case "day":
		case "yesterday":
		case "week":
		case "month":
		case "quarter":
		case "year":
		case "custom":
			return p;
		default:
			return "month";
	}
}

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
			if (onPeriodChange) onPeriodChange(toMobileAnalyticsPeriod(p));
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

			if (!sumRes.ok) {
				throw new Error(`Ошибка загрузки сводного отчёта (${sumRes.status})`);
			}

			const sumPayload = await parseJsonEnvelope(
				sumRes,
				exportSummaryEnvelopeSchema,
				"Ошибка разбора сводного отчёта",
			);

			let recPayload: ManagerReportsDataBundle["receivables"] = null;
			if (recRes.ok) {
				const parsedRec = await parseJsonEnvelope(
					recRes,
					exportReceivablesEnvelopeSchema,
					"Ошибка разбора отчёта дебиторки",
				);
				recPayload = parsedRec;
			} else {
				clientLogger.warn("Receivables report unavailable for CSV export", {
					module: "ExecutiveDashboard",
					status: recRes.status,
				});
			}

			let svcPayload: ManagerReportsDataBundle["services"] = null;
			if (svcRes.ok) {
				const parsedSvc = await parseJsonEnvelope(
					svcRes,
					exportServicesEnvelopeSchema,
					"Ошибка разбора отчёта услуг",
				);
				svcPayload = parsedSvc;
			} else {
				clientLogger.warn("Services report unavailable for CSV export", {
					module: "ExecutiveDashboard",
					status: svcRes.status,
				});
			}

			const now = new Date();
			const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
			const fromIso = sumPayload.period?.from
				? sumPayload.period.from.slice(0, 10)
				: todayIso;
			const toIso = sumPayload.period?.to
				? sumPayload.period.to.slice(0, 10)
				: todayIso;

			const bundle: ManagerReportsDataBundle = {
				period: { from: fromIso, to: toIso },
				summary: sumPayload,
				services: svcPayload,
				receivables: recPayload,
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
						label: "Зарплаты врачей (к выплате)",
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
			className="executive-dashboard-container space-y-2 sm:space-y-4"
			data-testid="executive-dashboard-root"
		>
			<div className="flex flex-wrap items-center justify-between gap-2 max-w-full">
				<div className="hidden md:block">
					<DenteSegmented
						options={tabOptions}
						value={activeTab}
						onChange={setActiveTab}
						size="sm"
						ariaLabel="Вкладки финансового пульта"
					/>
				</div>
				<div className="md:hidden grid grid-cols-2 gap-2 w-full">
					<DenteSelect
						ariaLabel="Раздел финансового пульта"
						value={activeTab}
						onChange={(val) => {
							const matched = tabOptions.find((t) => t.value === val);
							if (matched) setActiveTab(matched.value);
						}}
						options={tabOptions.map((o) => ({ value: o.value, label: o.shortLabel ?? o.label }))}
					/>
					<DenteSelect
						ariaLabel="Период сводки"
						value={currentPeriod}
						onChange={handlePeriodSelect}
						options={[
							{ value: "day", label: "Сегодня" },
							{ value: "week", label: "Неделя" },
							{ value: "month", label: "Месяц" },
							{ value: "quarter", label: "Квартал" },
							{ value: "year", label: "Год" },
						]}
					/>
				</div>

				<div className="hidden md:flex items-center justify-end gap-2 shrink-0 ml-auto">
					<div className="w-28">
						<DenteSelect
							ariaLabel="Период сводки"
							value={currentPeriod}
							onChange={handlePeriodSelect}
							options={[
								{ value: "day", label: "Сегодня" },
								{ value: "week", label: "Неделя" },
								{ value: "month", label: "Месяц" },
								{ value: "quarter", label: "Квартал" },
								{ value: "year", label: "Год" },
							]}
						/>
					</div>
					<div className="flex items-center gap-2">
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => void handleExportCsv()}
							data-testid="executive-export-csv-btn"
							clinicalAutonomy
							leftIcon={<Download className="w-3.5 h-3.5" />}
							title="Выгрузить сводный отчёт в CSV (Excel)"
						>
							<span>CSV</span>
						</DenteButton>

						<DenteButton
							variant="secondary"
							size="sm"
							onClick={handlePrint}
							clinicalAutonomy
							leftIcon={<Printer className="w-3.5 h-3.5" />}
							title="Распечатать отчёт"
						>
							<span>Печать</span>
						</DenteButton>
					</div>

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
						hidePeriodSelector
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
