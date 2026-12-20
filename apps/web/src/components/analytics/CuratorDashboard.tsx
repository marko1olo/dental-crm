import React, { useMemo, useState } from "react";
import {
	type CuratorFunnelStage,
	type CuratorPatientQueueItem,
	type Dashboard,
	calculateCuratorMetrics,
	filterAndSortCuratorQueue,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { CuratorConversionFunnel } from "./CuratorConversionFunnel";
import { CuratorQueueCard } from "./CuratorQueueCard";
import { TreatmentPlanStudioModal } from "../treatment-plans/TreatmentPlanStudioModal";
import { CuratorBriefModal } from "./curatorModules/CuratorBriefModal";
import { CuratorHeader } from "./curatorModules/CuratorHeader";
import { CuratorKpiCardsGrid } from "./curatorModules/CuratorKpiCardsGrid";
import { CuratorQueueFiltersBar } from "./curatorModules/CuratorQueueFiltersBar";
import {
	type ContextStaffMember,
	mapDashboardContextToQueue,
} from "./curatorModules/curatorContextQueueMapper";
import { useCuratorDashboardData } from "./curatorModules/useCuratorDashboardData";
import { DenteButton, DenteEmptyState } from "../ui";
import { Users } from "lucide-react";
import "./curatorDashboard.css";

export interface CuratorAssignmentTarget {
	readonly patientId: string;
	readonly patientName: string;
	readonly planId: string;
	readonly planTitle: string;
	readonly currentCuratorId?: string | null | undefined;
}

export interface CuratorDashboardProps {
	readonly onOpenPatientPlan?: ((patientId: string, planId: string) => void) | undefined;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly dashboard?: Dashboard | null | undefined;
	readonly className?: string | undefined;
}

export const CuratorDashboard: React.FC<CuratorDashboardProps> = ({
	onOpenPatientPlan,
	onOpenPatientCard,
	dashboard: propDashboard,
	className = "",
}) => {
	const storeDashboard = useAppStore((s) => s.dashboard);
	const dashboard = propDashboard !== undefined ? propDashboard : storeDashboard;
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const isSoloDoctor = clinicMode === "solo_doctor";
	const [selectedCuratorId, setSelectedCuratorId] = useState<string>("all");
	const [selectedStage, setSelectedStage] = useState<CuratorFunnelStage | "all">("all");
	const [selectedPriceRange, setSelectedPriceRange] = useState<"all" | "low" | "medium" | "high">("all");
	const [searchQuery, setSearchQuery] = useState<string>("");
	const [onlyAttentionFlags, setOnlyAttentionFlags] = useState<boolean>(false);
	const [sortBy, setSortBy] = useState<"priority" | "sum_desc" | "days_in_stage_desc" | "assigned_at_desc">("priority");
	const [assignmentTarget, setAssignmentTarget] = useState<CuratorAssignmentTarget | null>(null);
	const [briefTarget, setBriefTarget] = useState<CuratorPatientQueueItem | null>(null);
	const [openMenuPlanId, setOpenMenuPlanId] = useState<string | null>(null);
	const [visibleQueueCount, setVisibleQueueCount] = useState<number>(35);

	const staffCurators = useMemo(() => {
		const staff: readonly ContextStaffMember[] = (dashboard?.clinicSettings?.staff as readonly ContextStaffMember[] | undefined) ?? [];
		return staff.filter((s) => Boolean(s.active) && typeof s.role === "string" && ["curator", "administrator", "manager", "owner"].includes(s.role));
	}, [dashboard?.clinicSettings?.staff]);

	const fallbackQueue = useMemo(
		() => mapDashboardContextToQueue(dashboard?.treatmentPlanItems ?? [], dashboard?.patients ?? [], dashboard?.clinicSettings?.staff ?? [], staffCurators),
		[dashboard?.treatmentPlanItems, dashboard?.patients, dashboard?.clinicSettings?.staff, staffCurators],
	);

	const { queueItems, advanceStage } = useCuratorDashboardData(fallbackQueue);

	const filteredQueue = useMemo(
		() => filterAndSortCuratorQueue(queueItems, { curatorId: selectedCuratorId, stage: selectedStage, priceRange: selectedPriceRange, searchQuery, onlyWithAttentionFlags: onlyAttentionFlags, sortBy }),
		[queueItems, selectedCuratorId, selectedStage, selectedPriceRange, searchQuery, onlyAttentionFlags, sortBy],
	);

	const activeCurator = staffCurators.find((c) => c.id === selectedCuratorId);
	const metrics = useMemo(
		() => calculateCuratorMetrics(queueItems, selectedCuratorId, activeCurator?.fullName || "Все кураторы"),
		[queueItems, selectedCuratorId, activeCurator],
	);

	return (
		<div className={`curator-dashboard-container ${className}`}>
			<CuratorHeader
				staffCurators={staffCurators}
				selectedCuratorId={selectedCuratorId}
				onSelectCuratorId={(id) => { setSelectedCuratorId(id); setVisibleQueueCount(35); }}
				isSoloDoctor={isSoloDoctor}
			/>
			<CuratorKpiCardsGrid metrics={metrics} />
			<CuratorConversionFunnel metrics={metrics} selectedStage={selectedStage} onSelectStage={(stage) => { setSelectedStage(stage); setVisibleQueueCount(35); }} />

			<div className="curator-queue-section">
				<CuratorQueueFiltersBar
					searchQuery={searchQuery}
					onSearchChange={(q) => { setSearchQuery(q); setVisibleQueueCount(35); }}
					selectedPriceRange={selectedPriceRange}
					onSelectPriceRange={(r) => { setSelectedPriceRange(r); setVisibleQueueCount(35); }}
					onlyAttentionFlags={onlyAttentionFlags}
					onToggleAttentionFlags={() => { setOnlyAttentionFlags((v) => !v); setVisibleQueueCount(35); }}
					sortBy={sortBy}
					onSortChange={(s) => { setSortBy(s); setVisibleQueueCount(35); }}
				/>

				<div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
					{filteredQueue.length === 0 ? (
						<DenteEmptyState
							icon={<Users className="w-10 h-10" />}
							title="Пациентов по выбранным фильтрам не найдено"
							description="Измените фильтры суммы, этапа или строку поиска."
						/>
					) : (
						<>
							{filteredQueue.slice(0, visibleQueueCount).map((item) => (
								<CuratorQueueCard
									key={item.treatmentPlanId}
									item={item}
									isOpenMenu={openMenuPlanId === item.treatmentPlanId}
									onToggleMenu={() => setOpenMenuPlanId((prev) => (prev === item.treatmentPlanId ? null : item.treatmentPlanId))}
									onCloseMenu={() => setOpenMenuPlanId(null)}
									onOpenPatientCard={onOpenPatientCard}
									onOpenPatientPlan={onOpenPatientPlan}
									onOpenBrief={setBriefTarget}
									isSoloDoctor={isSoloDoctor}
									onAdvanceStage={(it) => {
										const next = (it.funnelStage === "consultation" ? "plan_negotiation" : it.funnelStage === "plan_negotiation" ? "prepayment" : it.funnelStage === "prepayment" ? "treatment_start" : "completed") as CuratorFunnelStage;
										advanceStage(it.patientId, it.treatmentPlanId, next);
									}}
									onAssignCurator={setAssignmentTarget}
								/>
							))}
							{filteredQueue.length > visibleQueueCount && (
								<div className="flex justify-center pt-2">
									<DenteButton
										variant="secondary"
										size="md"
										onClick={() => setVisibleQueueCount((c) => c + 35)}
										clinicalAutonomy
									>
										Показать ещё ({filteredQueue.length - visibleQueueCount})
									</DenteButton>
								</div>
							)}
						</>
					)}
				</div>
			</div>

			{assignmentTarget && (
				<TreatmentPlanStudioModal
					key={assignmentTarget.patientId || "draft"}
					isOpen={Boolean(assignmentTarget)}
					onClose={() => setAssignmentTarget(null)}
					patientId={assignmentTarget.patientId}
					patientName={assignmentTarget.patientName}
					planId={assignmentTarget.planId}
					initialActiveTab="curator"
				/>
			)}

			<CuratorBriefModal
				key={briefTarget?.treatmentPlanId ?? "closed"}
				open={Boolean(briefTarget)}
				planId={briefTarget?.treatmentPlanId ?? null}
				patientName={briefTarget?.patientFullName ?? ""}
				planTitle={briefTarget?.treatmentPlanTitle ?? ""}
				onClose={() => setBriefTarget(null)}
			/>
		</div>
	);
};
