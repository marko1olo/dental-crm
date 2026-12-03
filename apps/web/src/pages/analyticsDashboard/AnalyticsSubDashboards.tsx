import { lazy, Suspense } from "react";
import { Sparkles } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { CuratorDashboard } from "../../components/analytics/CuratorDashboard";
import { ExecutiveDashboard } from "../../components/analytics/ExecutiveDashboard";
import { LostPatientsPanel } from "../../components/analytics/LostPatientsPanel";
import { MarketingAttributionDashboard } from "../../components/analytics/MarketingAttributionDashboard";
import { FreedSlotsPanel } from "../../components/schedule/FreedSlotsPanel";
import { emitClinicEvent, navigateToStudio } from "../../lib/clinicEventBus";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import type { AnalyticsSubDashboardsProps } from "./types";

const ManagerialPnlDashboardModal = lazy(() =>
	import("../../components/finance/pnl/ManagerialPnlDashboardModal").then((module) => ({
		default: module.ManagerialPnlDashboardModal,
	})),
);

export function AnalyticsSubDashboards({
	analyticsSection,
	setAnalyticsSection,
	dateRange,
	setDateRange,
	isFinancialAnalyticsOpen,
	setIsFinancialAnalyticsOpen,
}: AnalyticsSubDashboardsProps) {
	return (
		<>
			{(analyticsSection === "executive" || analyticsSection === "clinic" || analyticsSection === "operational" || analyticsSection === "reports") && (
				<ExecutiveDashboard
					hideHeaderToolbar={false}
					initialTab={analyticsSection === "operational" ? "chairs" : (analyticsSection === "reports" ? "financial" : undefined)}
					period={
						dateRange === "today"
							? "day"
							: dateRange === "yesterday"
								? "yesterday"
								: dateRange === "week"
									? "week"
									: dateRange === "quarter"
										? "quarter"
										: dateRange === "year"
											? "year"
											: "month"
					}
					onPeriodChange={(p) => {
						if (p === "day") setDateRange("today");
						else if (p === "yesterday") setDateRange("yesterday");
						else if (p === "week") setDateRange("week");
						else if (p === "month") setDateRange("month");
						else if (p === "quarter") setDateRange("quarter");
						else if (p === "year") setDateRange("year");
					}}
					onNavigateToSection={(s) => {
						if (s === "financial_analytics") {
							setIsFinancialAnalyticsOpen(true);
						} else if (
							s === "executive" ||
							s === "reports" ||
							s === "operational" ||
							s === "curators" ||
							s === "lost_patients" ||
							s === "freed_slots" ||
							s === "marketing" ||
							s === "clinic"
						) {
							setAnalyticsSection(s);
						}
					}}
					onOpenFinancialAnalytics={() => setIsFinancialAnalyticsOpen(true)}
				/>
			)}

			{analyticsSection === "marketing" && (
				<div className="space-y-6">
					<MarketingAttributionDashboard />
				</div>
			)}

			{analyticsSection === "curators" && (
				<CuratorDashboard
					onOpenPatientCard={(patientId) => {
						usePatientStore.getState().setSelectedPatientId(patientId);
						useAppStore.getState().setCurrentView("patients");
					}}
					onOpenPatientPlan={(patientId, planId) => {
						usePatientStore.getState().setSelectedPatientId(patientId);
						useAppStore.getState().setCurrentView("pipeline");
						emitClinicEvent("workspace:navigate", {
							view: "treatment_plans",
							entityId: planId,
						});
					}}
				/>
			)}

			{analyticsSection === "lost_patients" && (
				<div className="space-y-6">
					<LostPatientsPanel />
					<div
						className="p-5 rounded-2xl border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] shadow-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4"
						data-testid="analytics-recalls-hub-cta"
					>
						<div className="space-y-1">
							<h3 className="font-semibold text-base flex items-center gap-2">
								<Sparkles className="w-4 h-4 text-[var(--primary)]" />
								Централизованный хаб профосмотров и реколлов
							</h3>
							<p className="text-xs sm:text-sm text-[var(--muted)]">
								Единый клинический центр повторных вызовов, контроля имплантации и приглашений пациентов.
							</p>
						</div>
						<DenteButton
							variant="primary"
							size="md"
							className="shrink-0"
							onClick={() => navigateToStudio({ kind: "recalls" })}
						>
							Открыть хаб профосмотров
						</DenteButton>
					</div>
				</div>
			)}

			{analyticsSection === "freed_slots" && (
				<FreedSlotsPanel />
			)}

			{isFinancialAnalyticsOpen && (
				<Suspense fallback={null}>
					<ManagerialPnlDashboardModal
						isOpen={isFinancialAnalyticsOpen}
						onClose={() => setIsFinancialAnalyticsOpen(false)}
					/>
				</Suspense>
			)}
		</>
	);
}
