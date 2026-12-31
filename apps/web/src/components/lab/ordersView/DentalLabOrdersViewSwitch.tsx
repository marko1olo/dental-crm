import React from "react";
import { AlertCircle, FlaskConical, Loader2, Plus, RefreshCw } from "lucide-react";
import { DenteButton, DenteEmptyState } from "../../ui/index.js";
import { LabOrdersTable } from "./LabOrdersTable";
import { LabOrderCardsGrid } from "./LabOrderCardsGrid";
import { getStatusBadge } from "./constants";
import type { useDentalLabOrders } from "./useDentalLabOrders";
import { DentalLabOrdersKanbanView } from "./DentalLabOrdersKanbanView";
import { LabSettlementActsPanel } from "../LabSettlementActsPanel";
import { LabPartnersAndTokensPanel } from "../LabPartnersAndTokensPanel";

export interface DentalLabOrdersViewSwitchProps {
	readonly logic: ReturnType<typeof useDentalLabOrders>;
}

export function DentalLabOrdersViewSwitch({ logic }: DentalLabOrdersViewSwitchProps): React.JSX.Element {
	const {
		isLoading, error, fetchOrders, viewMode, filteredOrders,
		openMenuOrderId, setOpenMenuOrderId, setSelectedTimelineOrderId,
		handleOpenNewOrder, handleOpenEditOrder, handleOpenPrintOrder,
		handleAttachBitePhoto, handleTechnicianComment, handleRepeatFitting, handleReclamation,
		handleOpenReadyInClinicPrompt, handleOpenTracking, handleView3DScan, handlePayFromCashbox,
		handleMarkInstalled, handleAttach3DScan, copyPortalLink,
	} = logic;

	if (viewMode === "settlements") {
		return <LabSettlementActsPanel />;
	}

	if (viewMode === "partners") {
		return <LabPartnersAndTokensPanel />;
	}

	if (isLoading) {
		return (
			<div className="p-12 text-center text-[var(--ink-muted)] flex items-center justify-center gap-2">
				<Loader2 className="w-5 h-5 animate-spin text-[var(--primary-text)] shrink-0" aria-hidden="true" />
				<span>Загружаем наряды лаборатории</span>
			</div>
		);
	}

	if (error) {
		return (
			<div
				role="alert"
				data-testid="lab-orders-load-error"
				className="p-4 sm:p-5 bg-[var(--bad-bg)] border border-[var(--bad-line)] rounded-2xl text-[var(--bad-fg)] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
			>
				<div className="flex items-start gap-3 min-w-0">
					<AlertCircle className="w-5 h-5 text-current shrink-0 mt-0.5" aria-hidden="true" />
					<div className="min-w-0">
						<div className="font-bold">Не удалось загрузить наряды лаборатории</div>
						<div className="text-xs text-[var(--ink)] mt-0.5">{error}</div>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					className="shrink-0 self-start sm:self-auto"
					onClick={() => void fetchOrders()}
					leftIcon={<RefreshCw className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
				>
					Повторить
				</DenteButton>
			</div>
		);
	}

	if (viewMode === "kanban") {
		return <DentalLabOrdersKanbanView logic={logic} />;
	}

	if (filteredOrders.length === 0) {
		return (
			<DenteEmptyState
				icon={<FlaskConical className="w-10 h-10 text-[var(--primary-text)]" />}
				title="Нет активных заказов в лабораторию"
				description="Оформите новый заказ-наряд на коронки, элайнеры, бюгели или виниры с расцветкой VITA и расчётом удержания с врача."
			>
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={handleOpenNewOrder}
					data-testid="empty-state-add-first-lab-order-btn"
					leftIcon={<Plus className="w-4 h-4" />}
				>
					Новый наряд
				</DenteButton>
			</DenteEmptyState>
		);
	}

	if (viewMode === "table") {
		return (
			<LabOrdersTable
				orders={filteredOrders} openMenuOrderId={openMenuOrderId} setOpenMenuOrderId={setOpenMenuOrderId}
				onSelectTimelineOrder={(id) => setSelectedTimelineOrderId((prev) => (prev === id ? null : id))}
				onOpenReadyInClinicPrompt={handleOpenReadyInClinicPrompt} onOpenPrintOrder={handleOpenPrintOrder}
				onOpenTracking={handleOpenTracking} onView3DScan={handleView3DScan} onPayFromCashbox={handlePayFromCashbox}
				onMarkInstalled={handleMarkInstalled} onAttach3DScan={handleAttach3DScan} onAttachBitePhoto={handleAttachBitePhoto}
				onTechnicianComment={handleTechnicianComment} onRepeatFitting={handleRepeatFitting} onReclamation={handleReclamation}
				onOpenEditOrder={handleOpenEditOrder} copyPortalLink={copyPortalLink} getStatusBadge={getStatusBadge}
				onBatchStatusChange={logic.handleBatchStatusChange}
			/>
		);
	}

	return (
		<LabOrderCardsGrid
			orders={filteredOrders} openMenuOrderId={openMenuOrderId} setOpenMenuOrderId={setOpenMenuOrderId}
			handleOpenPrintOrder={handleOpenPrintOrder} handleOpenTracking={handleOpenTracking}
			handleAttach3DScan={handleAttach3DScan} handleAttachBitePhoto={handleAttachBitePhoto}
			handleTechnicianComment={handleTechnicianComment} handleRepeatFitting={handleRepeatFitting}
			handleReclamation={handleReclamation} handleOpenEditOrder={handleOpenEditOrder}
			copyPortalLink={copyPortalLink} getStatusBadge={getStatusBadge}
			handleOpenReadyInClinicPrompt={handleOpenReadyInClinicPrompt} handlePayFromCashbox={handlePayFromCashbox}
			handleMarkInstalled={handleMarkInstalled} handleView3DScan={handleView3DScan}
		/>
	);
}
