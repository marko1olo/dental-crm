import React from "react";
import { X } from "lucide-react";
import { DenteButton } from "../../ui/index.js";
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

	const isOrdersCollectionMode =
		viewMode === "table" || viewMode === "cards" || viewMode === "kanban";

	return (
		<main
			className="w-full max-w-full space-y-2.5 overflow-x-clip"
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
					onRefresh={() => void fetchOrders()}
					isLoading={isLoading}
					onOpenNewOrder={handleOpenNewOrder}
				/>
			)}

			{isOrdersCollectionMode && selectedTimelineOrder && (
				<div className="relative">
					<DentalLabStageTrackingTimeline
						order={selectedTimelineOrder}
						onAdvanceStage={async (id, nextStage) => {
							await handleStatusChange(id, nextStage);
						}}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => setSelectedTimelineOrderId(null)}
						className="absolute top-2 right-2 px-1.5"
						title="Закрыть таймлайн"
						aria-label="Закрыть таймлайн"
						leftIcon={<X className="w-4 h-4" />}
					/>
				</div>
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
