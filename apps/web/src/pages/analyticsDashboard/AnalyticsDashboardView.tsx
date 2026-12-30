import "../AnalyticsDashboardView.css";
import { useCallback, useEffect, useState } from "react";
import { ExecutiveAnalyticsStudioModal } from "../../components/analytics/ExecutiveAnalyticsStudioModal";
import { useClinicAnalyticsSSOT } from "../../components/analytics/useAnalyticsDashboardData";
import {
	allTimeCustomRange,
	mapDateRangeToAnalyticsPeriod,
} from "../../components/analytics/periodMapping";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import {
	getClinicHashRouteSnapshot,
	navigateClinicHash,
	subscribeClinicHashRoute,
	type ClinicHashRouteSnapshot,
} from "../../router/hashRouteBus";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { AnalyticsHeaderBar, resolveAnalyticsHeaderVisibility } from "./AnalyticsHeaderBar";
import { AnalyticsSubDashboards } from "./AnalyticsSubDashboards";
import type { AnalyticsSection } from "./types";
import { onClinicEvent } from "../../lib/clinicEventBus";

function resolveAnalyticsSectionFromLocation(snapshot?: ClinicHashRouteSnapshot): AnalyticsSection {
	if (!snapshot && typeof window === "undefined") return "executive";
	const snap = snapshot ?? getClinicHashRouteSnapshot();
	const subTab = (snap.params.get("subTab") || "").toLowerCase();
	const hash = snap.hash.toLowerCase();
	const search = snap.search.toLowerCase();

	if (subTab === "reports" || hash.includes("reports") || search.includes("reports") || hash.includes("payout") || search.includes("payout")) {
		return "reports";
	}
	if (subTab === "operational" || hash.includes("operational") || hash.includes("chairs")) {
		return "operational";
	}
	if (subTab === "curators" || hash.includes("curator") || search.includes("curator")) {
		return "curators";
	}
	if (subTab === "lost_patients" || hash.includes("lost") || search.includes("lost")) {
		return "lost_patients";
	}
	if (subTab === "freed_slots" || hash.includes("slots") || search.includes("slots")) {
		return "freed_slots";
	}
	if (subTab === "marketing" || hash.includes("marketing") || search.includes("marketing")) {
		return "marketing";
	}
	if (subTab === "clinic") {
		return "clinic";
	}
	return "executive";
}

export function AnalyticsDashboardView() {
	const [dateRange, setDateRange] = useState<string>("month");
	const [branchFilter, setBranchFilter] = useState<string>("all");
	const { hasLeadsKanban, hasMarketingModule, hasMultipleChairs } = useWorkspaceProfile();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicTimezone = useEffectiveClinicTimezone();
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const { showPnl } = resolveAnalyticsHeaderVisibility({
		clinicMode,
		selectedWorkspaceRole,
		hasLeadsKanban,
		hasMarketingModule,
		hasMultipleChairs,
	});
	const [analyticsSection, setAnalyticsSectionState] = useState<AnalyticsSection>(() => {
		const initial = resolveAnalyticsSectionFromLocation();
		if (!showPnl && initial === "reports") return "operational";
		return initial;
	});
	const [isFinancialAnalyticsOpen, setIsFinancialAnalyticsOpen] = useState(false);
	const [isAnalyticsStudioOpen, setIsAnalyticsStudioOpen] = useState(false);

	const setAnalyticsSection = useCallback(
		(nextSection: AnalyticsSection) => {
			const safeNext = !showPnl && nextSection === "reports" ? "operational" : nextSection;
			setAnalyticsSectionState(safeNext);
			if (getClinicHashRouteSnapshot().appView !== "marketing") {
				navigateClinicHash(
					{
						view: "analytics",
						subTab: safeNext === "executive" ? "" : safeNext,
						preserveParams: true,
					},
					{ replace: true },
				);
			}
		},
		[showPnl],
	);

	useEffect(() => {
		if (!showPnl && analyticsSection === "reports") {
			setAnalyticsSection("operational");
		}
	}, [analyticsSection, setAnalyticsSection, showPnl]);

	useEffect(() => {
		const handleRouteChange = (snap: ClinicHashRouteSnapshot) => {
			const hash = snap.hash.toLowerCase();
			if (hash.includes("analytics-studio") || hash.includes("executive-studio")) {
				if (showPnl) setIsAnalyticsStudioOpen(true);
				return;
			}
			const next = resolveAnalyticsSectionFromLocation(snap);
			setAnalyticsSectionState(!showPnl && next === "reports" ? "operational" : next);
		};

		const handleOpenStudio = () => {
			if (showPnl) setIsAnalyticsStudioOpen(true);
		};

		const unsubRoute = subscribeClinicHashRoute(handleRouteChange, { immediate: true });
		const unsubClinicEv_0 = onClinicEvent("ui:open-analytics-studio", () => { handleOpenStudio(); });

		return () => {
			unsubRoute();
			unsubClinicEv_0();
		};
	}, [showPnl]);

	const mappedPeriod = mapDateRangeToAnalyticsPeriod(dateRange);
	const {
		loading,
		retry,
		handleExportCsv,
	} = useClinicAnalyticsSSOT(
		// R30 MC-7: "all" теперь честно запрашивает custom + from/to, а не тихий месяц
		mappedPeriod,
		mappedPeriod === "custom" ? allTimeCustomRange(clinicTimezone) : undefined,
		{ enabled: showPnl },
	);

	return (
		// id="analytics" — канонический идентификатор раздела для селекторов и тестовых инспекций
		<section
			id="analytics"
			className="analytics-dashboard pb-32"
			aria-label="Аналитика клиники"
			data-testid="analytics-dashboard-view"
		>
			<AnalyticsHeaderBar
				updatedAt={null}
				dateRange={dateRange}
				setDateRange={setDateRange}
				branchFilter={branchFilter}
				setBranchFilter={setBranchFilter}
				analyticsSection={analyticsSection}
				setAnalyticsSection={setAnalyticsSection}
				loading={loading}
				onExportCsv={() => handleExportCsv("DENTE Dental CRM")}
				onRetry={retry}
				onOpenMarketingRoi={() => setAnalyticsSection("marketing")}
				onOpenFinancialAnalytics={() => {
					if (showPnl) setIsFinancialAnalyticsOpen(true);
				}}
				onOpenExecutiveStudio={() => {
					if (showPnl) setIsAnalyticsStudioOpen(true);
				}}
			/>

			<AnalyticsSubDashboards
				analyticsSection={analyticsSection}
				setAnalyticsSection={setAnalyticsSection}
				dateRange={dateRange}
				setDateRange={setDateRange}
				isFinancialAnalyticsOpen={showPnl && isFinancialAnalyticsOpen}
				setIsFinancialAnalyticsOpen={(open) => {
					setIsFinancialAnalyticsOpen(showPnl ? open : false);
				}}
			/>

			{/* Каноническая модалка Студии управленческой аналитики */}
			{showPnl && (
				<ExecutiveAnalyticsStudioModal
					isOpen={isAnalyticsStudioOpen}
					onClose={() => setIsAnalyticsStudioOpen(false)}
					initialPeriod={mappedPeriod}
				/>
			)}

			{/* Clearance spacer for floating softphone and dev HUD triggers */}
			<div className="h-24 w-full" aria-hidden="true" />
		</section>
	);
}
