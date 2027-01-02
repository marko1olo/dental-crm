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

import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
	Armchair,
	BarChart3,
	Building2,
	Calculator,
	ChevronDown,
	CreditCard,
	Download,
	FileText,
	Printer,
	Repeat,
	Users,
	Wallet,
} from "lucide-react";
import { canViewAllDoctorPayrolls, canViewFinancialReports } from "@dental/shared";
import { z } from "zod";
import { AnalyticsInsightsPanel, type AnalyticsInsightsSubtab } from "./AnalyticsInsightsPanel";
import { ChairOccupancyReport } from "./ChairOccupancyReport";
import { DoctorPayrollReport } from "./DoctorPayrollReport";
import { ExecutiveFinancialSummary } from "./ExecutiveFinancialSummary";
import { ExecutiveReceivablesPanel } from "./ExecutiveReceivablesPanel";
import { RebookingConversionPanel } from "./RebookingConversionPanel";
import { canAccessFraudAudit } from "./fraudAuditAccess";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useOrgSwitchGeneration } from "../../hooks/useOrgSwitchGeneration";
import { parseJsonEnvelope } from "../../lib/apiResponseHandler";
import { buildOrgScopedStorageKey } from "../../lib/orgScope";
import {
	boundedReportsAllTimeRange,
	todayIso as todayCalendarIso,
	yesterdayRange,
} from "./periodMapping";
import { denteClinicalReadHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { useEffectiveClinicName } from "../../lib/effectiveClinicName";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useSettingsStore } from "../../store/settingsStore";
import { showToast } from "../GlobalToast";
import { useActiveBranchContext } from "../../features/network-hq/useNetworkHqApi";
import { DenteButton, DentePopover, DenteSegmented, DenteSelect, type DenteSegmentedOption } from "../ui";
import {
	generateManagerReportsCsv,
	type ManagerReportsDataBundle,
	triggerCsvDownload,
} from "./analyticsCsvUtils";
import { exportExecutiveSummaryReportPdf } from "../finance/shared/financialReportPdfExporter";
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
	| "insights"
	| "network_hq";

export function resolveExecutiveTabStorageKey(explicitOrgId?: string | null): string {
	return buildOrgScopedStorageKey("dente_executive_tab", explicitOrgId);
}

export function readSavedExecutiveTab(explicitOrgId?: string | null): string | null {
	const key = resolveExecutiveTabStorageKey(explicitOrgId);
	if (typeof sessionStorage !== "undefined") {
		try {
			const val = sessionStorage.getItem(key);
			if (val) return val;
		} catch (err) {
			clientLogger.warn("[ExecutiveDashboard] Failed to read session executive tab:", err);
		}
	}
	if (typeof localStorage !== "undefined") {
		try {
			return localStorage.getItem(key);
		} catch (err) {
			clientLogger.warn("[ExecutiveDashboard] Failed to read local executive tab:", err);
		}
	}
	return null;
}

export function resolveNextExecutiveActiveTab(params: {
	readonly activeTab: ExecutiveActiveTab;
	readonly prevInitialTab: ExecutiveDashboardProps["initialTab"];
	readonly nextInitialTab: ExecutiveDashboardProps["initialTab"];
	readonly fallbackTab: ExecutiveActiveTab;
	readonly isTabAllowed: (tab: ExecutiveActiveTab) => boolean;
}): ExecutiveActiveTab {
	if (
		params.prevInitialTab !== params.nextInitialTab &&
		params.nextInitialTab &&
		params.isTabAllowed(params.nextInitialTab)
	) {
		return params.nextInitialTab;
	}
	if (!params.isTabAllowed(params.activeTab)) {
		return params.fallbackTab;
	}
	return params.activeTab;
}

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
	const showFinancialTab =
		canViewFinancialReports(params.selectedWorkspaceRole) ||
		(params.selectedWorkspaceRole === "doctor" && isSoloDoctor);
	const showChairsTab = showFinancialTab && (!isSoloDoctor || params.hasMultipleChairs);
	const showRebookingTab = showFinancialTab;
	const showFraudAuditTab = canAccessFraudAudit(params.selectedWorkspaceRole, isSoloDoctor);
	const showPnlButton = showFinancialTab;
	return {
		isSoloDoctor,
		showPayrollTab,
		showChairsTab,
		showRebookingTab,
		showFinancialTab,
		showFraudAuditTab,
		showPnlButton,
	};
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

const ExecutiveDashboardContent: React.FC<ExecutiveDashboardProps> = (props) => {
	const {
		period = "month",
		initialTab,
		onPeriodChange,
		onNavigateToSection,
		onOpenFinancialAnalytics,
		workspaceRole,
	} = props;

	const isMobile = useIsMobile();
	const { hasPayrollModule, hasMultipleChairs } = useWorkspaceProfile();
	const storeWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const selectedWorkspaceRole = workspaceRole ?? storeWorkspaceRole;
	const clinicName = useEffectiveClinicName();
	const clinicTimezone = useEffectiveClinicTimezone();
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const { isSoloDoctor, isMultiBranch, canViewExecutiveHq } = useActiveBranchContext();
	const showNetworkHqTab = !isSoloDoctor && isMultiBranch && canViewExecutiveHq;
	const {
		showPayrollTab,
		showChairsTab,
		showRebookingTab,
		showFinancialTab,
		showFraudAuditTab,
		showPnlButton,
	} = resolveExecutiveDashboardVisibility({
		clinicMode,
		selectedWorkspaceRole,
		hasPayrollModule,
		hasMultipleChairs,
	});
	const fallbackTab: ExecutiveActiveTab = showFinancialTab
		? "financial"
		: showChairsTab
			? "chairs"
			: "insights";

	const isExecutiveTabAllowed = useCallback(
		(tab: ExecutiveActiveTab): boolean => {
			if (tab === "payroll") return showPayrollTab;
			if (tab === "chairs") return showChairsTab;
			if (tab === "financial" || tab === "receivables") return showFinancialTab;
			if (tab === "rebooking") return showRebookingTab;
			if (tab === "network_hq") return showNetworkHqTab;
			return true;
		},
		[showChairsTab, showFinancialTab, showNetworkHqTab, showPayrollTab, showRebookingTab],
	);

	const [activeTab, setActiveTab] = useState<ExecutiveActiveTab>(() => {
		if (initialTab && isExecutiveTabAllowed(initialTab)) {
			return initialTab;
		}
		if (typeof window !== "undefined") {
			const savedTab = readSavedExecutiveTab();
			if (
				(savedTab === "payroll" && showPayrollTab) ||
				(savedTab === "chairs" && showChairsTab) ||
				(savedTab === "network_hq" && showNetworkHqTab) ||
				(savedTab === "financial" && showFinancialTab) ||
				(savedTab === "receivables" && showFinancialTab) ||
				(savedTab === "rebooking" && showRebookingTab) ||
				savedTab === "insights"
			) {
				return savedTab;
			}
			const h = window.location.hash.toLowerCase();
			const s = window.location.search.toLowerCase();
			if (showNetworkHqTab && (h.includes("network_hq") || s.includes("network_hq"))) {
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
			if (
				showRebookingTab &&
				(h.includes("rebooking") || s.includes("rebooking") || h.includes("retention") || s.includes("retention"))
			) {
				return "rebooking";
			}
			if (showFinancialTab && (h.includes("receivables") || s.includes("receivables") || h.includes("debt"))) {
				return "receivables";
			}
			if (
				h.includes("insights") ||
				s.includes("insights") ||
				(showFraudAuditTab && (h.includes("subtab=fraud") || s.includes("subtab=fraud")))
			) {
				return "insights";
			}
		}
		return fallbackTab;
	});
	const [insightsInitialSubtab, setInsightsInitialSubtab] = useState<AnalyticsInsightsSubtab>(() => {
		if (typeof window !== "undefined" && showFraudAuditTab) {
			const h = window.location.hash.toLowerCase();
			const s = window.location.search.toLowerCase();
			if (h.includes("subtab=fraud") || s.includes("subtab=fraud")) {
				return "fraud";
			}
		}
		return "overview";
	});
	const [currentPeriod, setCurrentPeriod] = useState<string>(period);
	const [isPnlModalOpen, setIsPnlModalOpen] = useState(false);

	const handleOpenFraudAudit = useCallback(() => {
		if (!showFraudAuditTab) return;
		setInsightsInitialSubtab("fraud");
		setActiveTab("insights");
	}, [showFraudAuditTab]);

	const prevInitialTabRef = useRef<ExecutiveDashboardProps["initialTab"]>(initialTab);

	// Синхронизируем смену внешнего initialTab ТОЛЬКО когда prop действительно изменился,
	// чтобы клики по внутренним табам (Зарплаты/Повторы/Дебиторка/Сводка) не сбрасывались обратно.
	useEffect(() => {
		const nextTab = resolveNextExecutiveActiveTab({
			activeTab,
			prevInitialTab: prevInitialTabRef.current,
			nextInitialTab: initialTab,
			fallbackTab,
			isTabAllowed: isExecutiveTabAllowed,
		});
		prevInitialTabRef.current = initialTab;
		if (nextTab !== activeTab) {
			setActiveTab(nextTab);
		}
	}, [activeTab, fallbackTab, initialTab, isExecutiveTabAllowed]);

	// R30 MC-7: внешний селектор должен вести внутренний период (сегменты синхронны)
	useEffect(() => {
		setCurrentPeriod(period);
	}, [period]);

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

	const loadExecutiveExportBundle = useCallback(async () => {
		// VC-02: /api/reports/* валидирует spanDays <= 400 (reportsShared.MAX_PERIOD_DAYS)
		const periodQuery = (() => {
			if (currentPeriod === "custom") {
				const range = boundedReportsAllTimeRange(clinicTimezone);
				return `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
			}
			if (currentPeriod === "yesterday") {
				const range = yesterdayRange(clinicTimezone);
				return `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;
			}
			return `period=${encodeURIComponent(currentPeriod)}`;
		})();
		const [sumRes, recRes, svcRes] = await Promise.all([
			fetch(`/api/reports/summary?${periodQuery}`, {
				headers: denteClinicalReadHeaders(),
			}),
			fetch("/api/reports/receivables", {
				headers: denteClinicalReadHeaders(),
			}),
			fetch(`/api/reports/services?${periodQuery}`, {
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
			recPayload = await parseJsonEnvelope(
				recRes,
				exportReceivablesEnvelopeSchema,
				"Ошибка разбора отчёта дебиторки",
			);
		} else {
			clientLogger.warn("Receivables report unavailable for export", {
				module: "ExecutiveDashboard",
				status: recRes.status,
			});
		}

		let svcPayload: ManagerReportsDataBundle["services"] = null;
		if (svcRes.ok) {
			svcPayload = await parseJsonEnvelope(
				svcRes,
				exportServicesEnvelopeSchema,
				"Ошибка разбора отчёта услуг",
			);
		} else {
			clientLogger.warn("Services report unavailable for export", {
				module: "ExecutiveDashboard",
				status: svcRes.status,
			});
		}

		const fallbackTodayIso = todayCalendarIso(clinicTimezone);
		const fromIso = sumPayload.period?.from ? sumPayload.period.from.slice(0, 10) : fallbackTodayIso;
		const toIso = sumPayload.period?.to ? sumPayload.period.to.slice(0, 10) : fallbackTodayIso;

		return {
			fromIso,
			toIso,
			sumPayload,
			bundle: {
				period: { from: fromIso, to: toIso },
				summary: sumPayload,
				services: svcPayload,
				receivables: recPayload,
				scheduleLoad: null,
			} satisfies ManagerReportsDataBundle,
		};
	}, [clinicTimezone, currentPeriod]);

	const handleExportCsv = useCallback(async () => {
		try {
			const { fromIso, toIso, bundle } = await loadExecutiveExportBundle();
			const csv = generateManagerReportsCsv(bundle, { clinicTimezone });
			const filename = `DENTE_Analytics_${fromIso}_${toIso}.csv`;
			triggerCsvDownload(csv, filename);
			showToast(`Сводный отчёт (${filename}) выгружен в CSV`, "success");
		} catch (err) {
			const reason = err instanceof Error && err.message.trim() ? err.message.trim() : "проверьте связь с сервером";
			clientLogger.warn("CSV export failed in ExecutiveDashboard", {
				module: "ExecutiveDashboard",
				error: reason,
			});
			showToast(
				`Не удалось выгрузить сводный отчёт в CSV (${reason}). Данные не изменены.`,
				"error",
				7000,
				{
					label: "Повторить",
					onAction: () => {
						void handleExportCsv();
					},
				},
			);
		}
	}, [clinicTimezone, loadExecutiveExportBundle]);

	const handleExportPdf = useCallback(async () => {
		try {
			const { fromIso, toIso, sumPayload } = await loadExecutiveExportBundle();
			exportExecutiveSummaryReportPdf({
				periodLabel: `${fromIso} — ${toIso}`,
				totalRevenueRub: sumPayload.revenue.totalRub,
				visitsTotal: sumPayload.appointments.total,
				rows: sumPayload.revenue.points,
				doctors: sumPayload.doctors.rows,
				clinicName: clinicName || undefined,
				clinicTimezone,
			});
			showToast("Финансовый отчёт выгружен в PDF", "success");
		} catch (err) {
			const reason = err instanceof Error && err.message.trim() ? err.message.trim() : "проверьте связь с сервером";
			clientLogger.warn("PDF export failed in ExecutiveDashboard", {
				module: "ExecutiveDashboard",
				error: reason,
			});
			showToast(
				`Не удалось сформировать PDF-отчёт (${reason}). Данные не изменены.`,
				"error",
				7000,
				{
					label: "Повторить",
					onAction: () => {
						void handleExportPdf();
					},
				},
			);
		}
	}, [clinicName, clinicTimezone, loadExecutiveExportBundle]);

	const tabOptions: DenteSegmentedOption<ExecutiveActiveTab>[] = [
		...(showFinancialTab
			? [
					{
						value: "financial" as const,
						label: "Финансы",
						shortLabel: "Финансы",
						icon: <CreditCard className="w-4 h-4" />,
						testId: "executive-tab-financial",
					},
				]
			: []),
		...(showPayrollTab
			? [
					{
						value: "payroll" as const,
						label: "Зарплаты",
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
						label: "Кресла",
						shortLabel: "Кресла",
						icon: <Armchair className="w-4 h-4" />,
						testId: "executive-tab-chairs",
					},
				]
			: []),
		...(showRebookingTab
			? [
					{
						value: "rebooking" as const,
						label: "Повторы",
						shortLabel: "Повторы",
						icon: <Repeat className="w-4 h-4" />,
						testId: "executive-tab-rebooking",
					},
				]
			: []),
		...(showFinancialTab
			? [
					{
						value: "receivables" as const,
						label: "Дебиторка",
						shortLabel: "Дебиторка",
						icon: <Wallet className="w-4 h-4" />,
						testId: "executive-tab-receivables",
					},
				]
			: []),
		{
			value: "insights",
			label: "Сводка",
			shortLabel: "Сводка",
			icon: <BarChart3 className="w-4 h-4" />,
			testId: "executive-tab-insights",
		},
		...(showNetworkHqTab
			? [
					{
						value: "network_hq" as const,
						label: "Сеть филиалов",
						shortLabel: "Сеть",
						icon: <Building2 className="w-4 h-4" />,
						testId: "executive-tab-network-hq",
					},
				]
			: []),
	];

	const renderExportMenuItems = (close: () => void) => (
		<div className="flex flex-col gap-1" role="menu">
			{showFinancialTab && (
				<>
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						role="menuitem"
						className="justify-start max-md:min-h-[44px]"
						data-testid="executive-export-csv-btn"
						clinicalAutonomy
						leftIcon={<Download className="w-4 h-4 text-current" />}
						onClick={() => {
							close();
							void handleExportCsv();
						}}
					>
						Скачать CSV
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						fullWidth
						role="menuitem"
						className="justify-start max-md:min-h-[44px]"
						data-testid="executive-export-pdf-btn"
						clinicalAutonomy
						leftIcon={<FileText className="w-4 h-4 text-current" />}
						onClick={() => {
							close();
							void handleExportPdf();
						}}
					>
						Скачать PDF
					</DenteButton>
				</>
			)}
			<DenteButton
				variant="ghost"
				size="sm"
				fullWidth
				role="menuitem"
				className="justify-start max-md:min-h-[44px]"
				data-testid="executive-export-print-btn"
				clinicalAutonomy
				leftIcon={<Printer className="w-4 h-4 text-current" />}
				onClick={() => {
					close();
					handlePrint();
				}}
			>
				Печать
			</DenteButton>
		</div>
	);

	const handleOpenPnl = () => {
		if (onOpenFinancialAnalytics) onOpenFinancialAnalytics();
		else if (onNavigateToSection) onNavigateToSection("financial_analytics");
		else setIsPnlModalOpen(true);
	};

	return (
		<div
			className="executive-dashboard-container space-y-1.5 sm:space-y-4"
			data-testid="executive-dashboard-root"
		>
			<div className="static flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 max-w-full">
				<div className="hidden md:block max-w-full overflow-x-auto">
					<DenteSegmented
						options={tabOptions}
						value={activeTab}
						onChange={setActiveTab}
						size="sm"
						ariaLabel="Вкладки финансового пульта"
					/>
				</div>
				<div className="md:hidden flex items-center gap-1.5 w-full min-w-0">
					<div className="flex-1 min-w-0">
						<DenteSelect
							ariaLabel="Раздел финансового пульта"
							value={activeTab}
							onChange={(val) => {
								const matched = tabOptions.find((t) => t.value === val);
								if (matched) setActiveTab(matched.value);
							}}
							options={tabOptions.map((o) => ({ value: o.value, label: o.shortLabel ?? o.label }))}
						/>
					</div>
					<div className="w-[106px] shrink-0">
						<DenteSelect
							ariaLabel="Период сводки"
							value={currentPeriod}
							onChange={handlePeriodSelect}
							options={[
								{ value: "day", label: "Сегодня" },
								{ value: "yesterday", label: "Вчера" },
								{ value: "week", label: "Неделя" },
								{ value: "month", label: "Месяц" },
								{ value: "quarter", label: "Квартал" },
								{ value: "year", label: "Год" },
								{ value: "custom", label: "Всё время" },
							]}
						/>
					</div>
					{activeTab !== "payroll" &&
						(showFinancialTab ? (
							<DentePopover
								align="end"
								side="bottom"
								widthPx={205}
								ariaLabel="Экспорт и печать отчёта"
								className="p-1.5"
								trigger={
									<DenteButton
										variant="secondary"
										size="sm"
										className="min-h-[44px] h-11 px-2.5 text-xs font-medium shrink-0"
										clinicalAutonomy
										data-testid="executive-mobile-export-menu-btn"
										rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" />}
									>
										Экспорт
									</DenteButton>
								}
							>
								{(close) => renderExportMenuItems(close)}
							</DentePopover>
						) : (
							<DenteButton
								variant="secondary"
								size="sm"
								className="min-h-[44px] h-11 px-2.5 text-xs font-medium shrink-0"
								clinicalAutonomy
								leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
								onClick={handlePrint}
							>
								Печать
							</DenteButton>
						))}
				</div>

				{activeTab !== "payroll" && (
					<div className="hidden md:flex md:flex-row md:items-center md:justify-end gap-2 w-auto ml-auto">
						<div className="hidden md:block w-[138px]">
							<DenteSelect
								ariaLabel="Период сводки"
								value={currentPeriod}
								onChange={handlePeriodSelect}
								options={[
									{ value: "day", label: "Сегодня" },
									{ value: "yesterday", label: "Вчера" },
									{ value: "week", label: "Неделя" },
									{ value: "month", label: "Месяц" },
									{ value: "quarter", label: "Квартал" },
									{ value: "year", label: "Год" },
									{ value: "custom", label: "Всё время" },
								]}
							/>
						</div>
						<div className="flex flex-wrap items-center gap-1.5 w-auto">
							{showFinancialTab ? (
								<DentePopover
									align="end"
									side="bottom"
									widthPx={205}
									ariaLabel="Экспорт и печать отчёта"
									className="p-1.5"
									trigger={
										<DenteButton
											variant="secondary"
											size="sm"
											className="shrink-0"
											data-testid="executive-export-menu-btn"
											clinicalAutonomy
											leftIcon={<Download className="w-3.5 h-3.5 shrink-0" />}
											rightIcon={<ChevronDown className="w-3.5 h-3.5 shrink-0" />}
											title="Выгрузить или распечатать отчёт"
										>
											Экспорт
										</DenteButton>
									}
								>
									{(close) => renderExportMenuItems(close)}
								</DentePopover>
							) : (
								<DenteButton
									variant="secondary"
									size="sm"
									className="shrink-0"
									onClick={handlePrint}
									clinicalAutonomy
									data-testid="executive-export-print-btn"
									leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
									title="Распечатать отчёт"
								>
									<span>Печать</span>
								</DenteButton>
							)}

							{showPnlButton && (
								<DenteButton
									variant="primary"
									size="sm"
									className="shrink-0"
									clinicalAutonomy
									leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />}
									onClick={handleOpenPnl}
								>
									<span>Отчёт о прибыли</span>
								</DenteButton>
							)}
						</div>
					</div>
				)}
			</div>

			{/* Контент активного экрана */}
			<div className="executive-active-view-wrapper min-h-[400px]">
				{activeTab === "financial" && showFinancialTab && (
					<ExecutiveFinancialSummary
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						hidePeriodSelector
						workspaceRole={selectedWorkspaceRole}
						isSoloDoctor={isSoloDoctor}
						onOpenFraudAudit={showFraudAuditTab ? handleOpenFraudAudit : undefined}
					/>
				)}

				{activeTab === "payroll" && showPayrollTab && (
					<DoctorPayrollReport
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						onPrint={handlePrint}
						isSoloDoctor={isSoloDoctor}
					/>
				)}

				{activeTab === "chairs" && showChairsTab && (
					<ChairOccupancyReport
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						hidePeriodSelector
					/>
				)}

				{activeTab === "rebooking" && showRebookingTab && (
					<RebookingConversionPanel
						period={currentPeriod}
						onPeriodChange={handlePeriodSelect}
						onPrint={handlePrint}
						hidePeriodSelector
					/>
				)}

				{activeTab === "receivables" && showFinancialTab && (
					<ExecutiveReceivablesPanel period={currentPeriod} />
				)}

				{activeTab === "insights" && (
					<AnalyticsInsightsPanel
						period={currentPeriod}
						showFinancialTab={showFinancialTab}
						showFraudAuditTab={showFraudAuditTab}
						initialSubtab={insightsInitialSubtab}
						isSoloDoctor={isSoloDoctor}
						clinicTimezone={clinicTimezone}
					/>
				)}

				{activeTab === "network_hq" && showNetworkHqTab && (
					<Suspense fallback={null}>
						<NetworkHqDashboardTab />
					</Suspense>
				)}
			</div>

			{activeTab !== "payroll" && showPnlButton && (
				<div className="md:hidden pt-1">
					<DenteButton
						variant="primary"
						size="lg"
						fullWidth
						className="min-h-[52px] rounded-xl font-semibold shadow-md"
						clinicalAutonomy
						data-testid="executive-mobile-pnl-cta"
						leftIcon={<Calculator className="w-4 h-4 shrink-0" />}
						onClick={handleOpenPnl}
					>
						<span>Отчёт о прибыли</span>
					</DenteButton>
				</div>
			)}

			{isPnlModalOpen && showPnlButton && (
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

export const ExecutiveDashboard: React.FC<ExecutiveDashboardProps> = (props) => {
	const orgSwitchGen = useOrgSwitchGeneration();
	return <ExecutiveDashboardContent key={orgSwitchGen} {...props} />;
};
