import React, { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Clock, RefreshCw, X } from "lucide-react";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import {
	scanLabExchangeSlaAlertsApi,
} from "../exchange/useLabExchangeApi";
import type { LabSlaAlertDto } from "../exchange/labExchangeSchemas";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DentalLabStageTrackingTimeline } from "../DentalLabStageTrackingTimeline";
import { LabOrdersFilterBar } from "./LabOrdersFilterBar";
import { LabOrdersSegmentedNav } from "./LabOrdersSegmentedNav";
import { CANONICAL_STAGE_FILTERS } from "./constants";
import type { useDentalLabOrders } from "./useDentalLabOrders";
import { DentalLabOrdersViewSwitch } from "./DentalLabOrdersViewSwitch";

export interface DentalLabOrdersMainContentProps {
	readonly logic: ReturnType<typeof useDentalLabOrders>;
}

export function DentalLabOrdersMainContent({
	logic,
}: DentalLabOrdersMainContentProps): React.JSX.Element {
	const {
		isLoading, fetchOrders, searchQuery, setSearchQuery, statusFilter, setStatusFilter,
		doctorFilter, setDoctorFilter, viewMode, setViewMode, selectedTimelineOrderId,
		setSelectedTimelineOrderId, selectedTimelineOrder, stageCounts, metrics, doctorsList,
		setIsPriceMatrixModalOpen, handleOpenNewOrder, handleStatusChange,
	} = logic;

	const [overdueAlerts, setOverdueAlerts] = useState<readonly LabSlaAlertDto[]>([]);
	const [isScanningOverdue, setIsScanningOverdue] = useState(false);
	const [overdueScanError, setOverdueScanError] = useState<string | null>(null);
	const [isOverdueDismissed, setIsOverdueDismissed] = useState(false);

	const runOverdueCheck = useCallback(async (signal?: AbortSignal, notifyWhenClean = false) => {
		setIsScanningOverdue(true);
		setOverdueScanError(null);
		try {
			const res = await scanLabExchangeSlaAlertsApi(24, signal ? { signal } : undefined);
			if (signal?.aborted) return;
			setOverdueAlerts(res.alerts);
			setIsOverdueDismissed(false);
			if (notifyWhenClean && res.alerts.length === 0) {
				showToast("Просрочек по активным нарядам на ближайшие 24 часа нет", "success");
			}
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn("[DentalLabOrdersMainContent] Ошибка проверки просрочек по нарядам", err, {
				module: "Lab",
			});
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось проверить сроки готовности нарядов. Список работ на экране актуален — нажмите «Повторить».";
			setOverdueScanError(msg);
		} finally {
			if (!signal?.aborted) {
				setIsScanningOverdue(false);
			}
		}
	}, []);

	useEffect(() => {
		if (metrics.total === 0) {
			setOverdueAlerts([]);
			return;
		}
		const controller = new AbortController();
		void runOverdueCheck(controller.signal, false);
		return () => {
			controller.abort();
		};
	}, [metrics.total, runOverdueCheck]);

	const isOrdersCollectionMode =
		viewMode === "table" || viewMode === "cards" || viewMode === "kanban";

	const handleRefreshWithOverdueCheck = useCallback(() => {
		void fetchOrders();
		void runOverdueCheck(undefined, true);
	}, [fetchOrders, runOverdueCheck]);

	return (
		<main
			className="w-full max-w-full space-y-1.5 min-[1400px]:space-y-2.5 overflow-x-clip"
			data-testid="dental-lab-orders-view"
		>
			{isOrdersCollectionMode && (
				<LabOrdersFilterBar
					metrics={metrics}
					statusFilter={statusFilter}
					onStatusFilterChange={setStatusFilter}
					searchQuery={searchQuery}
					onSearchChange={setSearchQuery}
					doctorFilter={doctorFilter}
					onDoctorFilterChange={setDoctorFilter}
					doctorsList={doctorsList}
					onOpenPriceMatrix={() => setIsPriceMatrixModalOpen(true)}
					onOpenHubModal={() => logic.setIsHubModalOpen(true)}
					onRefresh={handleRefreshWithOverdueCheck}
					isLoading={isLoading || isScanningOverdue}
					onOpenNewOrder={handleOpenNewOrder}
				/>
			)}

			{isOrdersCollectionMode && overdueScanError ? (
				<div
					role="alert"
					data-testid="lab-overdue-scan-error"
					className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger-soft)] px-3 py-2 text-xs text-[var(--danger)]"
				>
					<span className="inline-flex items-center gap-1.5 min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span>{overdueScanError}</span>
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isScanningOverdue}
						onClick={() => void runOverdueCheck(undefined, true)}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{isOrdersCollectionMode && !isOverdueDismissed && overdueAlerts.length > 0 ? (
				<section
					className="rounded-xl border border-[var(--warn-fg)]/30 bg-[var(--paper)] px-3 py-2.5 flex flex-col gap-2"
					data-testid="lab-overdue-alerts-banner"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2 min-w-0 text-xs font-semibold text-[var(--ink)]">
							<Clock className="w-4 h-4 text-[var(--warn-fg)] shrink-0" aria-hidden="true" />
							<span>Просрочки по нарядам до ближайшего приёма</span>
							<DenteBadge tone="warning">{overdueAlerts.length}</DenteBadge>
						</div>
						<div className="flex items-center gap-1.5">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isScanningOverdue}
								onClick={() => void runOverdueCheck(undefined, true)}
								leftIcon={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
							>
								Проверить сроки
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsOverdueDismissed(true)}
								aria-label="Скрыть предупреждения о сроках"
								leftIcon={<X className="w-4 h-4" aria-hidden="true" />}
							/>
						</div>
					</div>
					<div className="flex flex-col gap-1">
						{overdueAlerts.slice(0, 3).map((alert) => (
							<div
								key={`${alert.labOrderId}-${alert.appointmentId}`}
								className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs"
							>
								<span className="text-[var(--ink)] truncate">
									{alert.orderNumber ? `Наряд №${alert.orderNumber}` : "Наряд"}
									{alert.toothFdi ? ` · зуб ${alert.toothFdi}` : ""}
									{alert.labPartnerName ? ` · ${alert.labPartnerName}` : ""} — {alert.message}
								</span>
								<DenteBadge tone={alert.severity === "critical" ? "danger" : "warning"}>
									{alert.hoursUntilAppointment <= 0
										? "Приём уже начался"
										: `До приёма ${Math.max(1, Math.round(alert.hoursUntilAppointment))} ч`}
								</DenteBadge>
							</div>
						))}
					</div>
				</section>
			) : null}

			{isOrdersCollectionMode && selectedTimelineOrder && (
				<DentalLabStageTrackingTimeline
					order={selectedTimelineOrder}
					onClose={() => setSelectedTimelineOrderId(null)}
					onAdvanceStage={async (id, nextStage) => {
						await handleStatusChange(id, nextStage);
					}}
				/>
			)}

			<LabOrdersSegmentedNav
				canonicalFilters={CANONICAL_STAGE_FILTERS}
				statusFilter={statusFilter}
				onStatusFilterChange={setStatusFilter}
				stageCounts={stageCounts}
				viewMode={viewMode}
				onViewModeChange={setViewMode}
			/>

			<DentalLabOrdersViewSwitch logic={logic} />
		</main>
	);
}
