import React, { useMemo, useState } from "react";
import {
	type CuratorFunnelStage,
	type CuratorPatientQueueItem,
	type Dashboard,
	calculateCuratorMetrics,
	filterAndSortCuratorQueue,
} from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import { useSettingsStore } from "../../store/settingsStore";
import { navigateToStudio } from "../../lib/clinicEventBus";
import { CuratorConversionFunnel } from "./CuratorConversionFunnel";
import { CuratorQueueCard } from "./CuratorQueueCard";
import { TreatmentPlanStudioModal } from "../treatment-plans/TreatmentPlanStudioModal";
import { CuratorBriefModal } from "./curatorModules/CuratorBriefModal";
import { CuratorHeader } from "./curatorModules/CuratorHeader";
import { CuratorKpiCardsGrid } from "./curatorModules/CuratorKpiCardsGrid";
import { CuratorQueueFiltersBar } from "./curatorModules/CuratorQueueFiltersBar";
import type { ContextStaffMember } from "./curatorModules/curatorContextQueueMapper";
import { useCuratorDashboardData } from "./curatorModules/useCuratorDashboardData";
import { DenteButton, DenteEmptyState } from "../ui";
import { AlertCircle, RefreshCw, Users } from "lucide-react";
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
	readonly onBookAppointment?: ((item: CuratorPatientQueueItem) => void) | undefined;
	readonly dashboard?: Dashboard | null | undefined;
	readonly initialError?: string | null | undefined;
	readonly className?: string | undefined;
}

export const CuratorDashboard: React.FC<CuratorDashboardProps> = ({
	onOpenPatientPlan,
	onOpenPatientCard,
	onBookAppointment,
	dashboard: propDashboard,
	initialError,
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
		return staff.filter((s) => Boolean(s.active) && typeof s.role === "string" && ["curator", "administrator", "senior_admin", "manager", "owner"].includes(s.role));
	}, [dashboard?.clinicSettings?.staff]);

	const { queueItems, isLoading, error, advanceStage, saveNote, refresh } = useCuratorDashboardData(initialError);

	const handleBookAppointment = (item: CuratorPatientQueueItem) => {
		if (onBookAppointment) {
			onBookAppointment(item);
			return;
		}
		usePatientStore.getState().setSelectedPatientId(item.patientId);
		navigateToStudio({
			kind: "quick_booking",
			patientId: item.patientId,
			...(item.doctorId ? { doctorId: item.doctorId } : {}),
		});
	};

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
		<div className={`curator-dashboard-container pb-24 md:pb-6 ${className}`}>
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
					{error ? (
						<div
							className="rounded-2xl border border-[var(--bad-line,var(--line))] bg-[var(--paper)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
							role="alert"
							data-testid="curator-dashboard-error"
						>
							<div className="flex items-start gap-3 min-w-0">
								<AlertCircle className="w-5 h-5 text-[var(--bad-fg,var(--danger))] shrink-0 mt-0.5" aria-hidden="true" />
								<div className="space-y-1 min-w-0">
									<p className="m-0 text-sm font-semibold text-[var(--ink)]">
										Не удалось загрузить воронку куратора
									</p>
									<p className="m-0 text-xs text-[var(--muted)]">{error}</p>
								</div>
							</div>
							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									void refresh();
								}}
								clinicalAutonomy
								data-testid="curator-dashboard-retry-btn"
								leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Повторить
							</DenteButton>
						</div>
					) : isLoading && queueItems.length === 0 ? (
						<div
							className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] p-6 text-center text-sm text-[var(--muted)]"
							data-testid="curator-dashboard-loading"
						>
							Загружаем очередь пациентов…
						</div>
					) : filteredQueue.length === 0 ? (
						<DenteEmptyState
							icon={<Users className="w-10 h-10" />}
							title={queueItems.length === 0 ? "В воронке пока нет планов лечения" : "По выбранным фильтрам пациентов нет"}
							description={
								queueItems.length === 0
									? "Новые планы лечения появятся здесь сразу после консультации врача."
									: "Сбросьте фильтр суммы, этапа или строку поиска, чтобы увидеть всю очередь."
							}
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
									onBookAppointment={handleBookAppointment}
									onSaveNote={(it, nextNotes) =>
										saveNote(it.patientId, it.treatmentPlanId, it.funnelStage, nextNotes)
									}
									onOpenBrief={setBriefTarget}
									isSoloDoctor={isSoloDoctor}
									onAdvanceStage={(it) => {
										const next = (it.funnelStage === "consultation" ? "plan_negotiation" : it.funnelStage === "plan_negotiation" ? "prepayment" : it.funnelStage === "prepayment" ? "treatment_start" : "completed") as CuratorFunnelStage;
										void advanceStage(it.patientId, it.treatmentPlanId, next);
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
