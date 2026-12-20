import "../AnalyticsDashboardView.css";
import { useCallback, useEffect, useState } from "react";
import { ExecutiveAnalyticsStudioModal } from "../../components/analytics/ExecutiveAnalyticsStudioModal";
import { useClinicAnalyticsSSOT } from "../../components/analytics/useAnalyticsDashboardData";
import {
	allTimeCustomRange,
	mapDateRangeToAnalyticsPeriod,
} from "../../components/analytics/periodMapping";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { buildClinicHashUrl } from "../../router/routeResolver";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { AnalyticsHeaderBar, resolveAnalyticsHeaderVisibility } from "./AnalyticsHeaderBar";
import { AnalyticsSubDashboards } from "./AnalyticsSubDashboards";
import type { AnalyticsSection } from "./types";
import { onClinicEvent } from "../../lib/clinicEventBus";

function resolveAnalyticsSectionFromLocation(): AnalyticsSection {
	if (typeof window === "undefined") return "executive";
	const rawHash = window.location.hash || "";
	const qIndex = rawHash.indexOf("?");
	const hashParams = new URLSearchParams(qIndex >= 0 ? rawHash.slice(qIndex + 1) : "");
	const searchParams = new URLSearchParams(window.location.search || "");
	const subTab = (hashParams.get("subTab") || searchParams.get("subTab") || "").toLowerCase();
	const hash = rawHash.toLowerCase();
	const search = (window.location.search || "").toLowerCase();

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
	const [dateRange, setDateRange] = useState<string>("all");
	const [branchFilter, setBranchFilter] = useState<string>("all");
	const { hasLeadsKanban, hasMarketingModule, hasMultipleChairs } = useWorkspaceProfile();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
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
			if (typeof window !== "undefined" && window.history?.replaceState) {
				const token = (window.location.hash || "").toLowerCase();
				if (!token.startsWith("#marketing")) {
					const nextHash = buildClinicHashUrl({
						view: "analytics",
						subTab: safeNext === "executive" ? undefined : safeNext,
					});
					window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${nextHash}`);
				}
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
		const handleHashChange = () => {
			const hash = window.location.hash.toLowerCase();
			if (hash.includes("analytics-studio") || hash.includes("executive-studio")) {
				if (showPnl) setIsAnalyticsStudioOpen(true);
				return;
			}
			const next = resolveAnalyticsSectionFromLocation();
			setAnalyticsSectionState(!showPnl && next === "reports" ? "operational" : next);
		};

		const handleOpenStudio = () => {
			if (showPnl) setIsAnalyticsStudioOpen(true);
		};

		window.addEventListener("hashchange", handleHashChange);
		const unsubClinicEv_0 = onClinicEvent("ui:open-analytics-studio", () => { handleOpenStudio(); });

		if (typeof window !== "undefined") {
			const hash = window.location.hash.toLowerCase();
			if (showPnl && (hash.includes("analytics-studio") || hash.includes("executive-studio"))) {
				setIsAnalyticsStudioOpen(true);
			}
		}

		return () => {
			window.removeEventListener("hashchange", handleHashChange);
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
