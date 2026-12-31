import React from "react";
import { CheckCircle2, Layers, MoreHorizontal, Printer } from "lucide-react";
import { DenteButton, DentePopover } from "../../ui/index.js";
import type { DentalLabOrderData } from "../DentalLabStudioModal";
import { LabOrderCardDropdownMenu } from "./LabOrderCardDropdownMenu";

export interface LabOrderCardActionsProps {
	order: DentalLabOrderData;
	openMenuOrderId: string | null;
	setOpenMenuOrderId: React.Dispatch<React.SetStateAction<string | null>> | ((id: string | null) => void);
	handleOpenPrintOrder: (order: DentalLabOrderData) => void;
	handleOpenTracking: (order: DentalLabOrderData) => void;
	handleAttach3DScan: (order: DentalLabOrderData) => void;
	handleAttachBitePhoto: (order: DentalLabOrderData) => void;
	handleTechnicianComment: (order: DentalLabOrderData) => void;
	handleRepeatFitting: (order: DentalLabOrderData) => void;
	handleReclamation: (order: DentalLabOrderData) => void;
	handleOpenEditOrder: (order: DentalLabOrderData) => void;
	copyPortalLink: (token?: string) => void;
	handleOpenReadyInClinicPrompt?: ((order: DentalLabOrderData) => void) | undefined;
	handlePayFromCashbox?: ((order: DentalLabOrderData) => void) | undefined;
	handleMarkInstalled?: ((order: DentalLabOrderData) => void) | undefined;
	handleView3DScan?: ((order: DentalLabOrderData) => void) | undefined;
}

export function LabOrderCardActions({
	order, openMenuOrderId, setOpenMenuOrderId, handleOpenPrintOrder, handleOpenTracking,
	handleAttach3DScan, handleAttachBitePhoto, handleTechnicianComment, handleRepeatFitting,
	handleReclamation, handleOpenEditOrder, copyPortalLink, handleOpenReadyInClinicPrompt,
	handlePayFromCashbox, handleMarkInstalled, handleView3DScan,
}: LabOrderCardActionsProps): React.JSX.Element {
	const isMenuOpen = openMenuOrderId === order.id;
	const isReadyInClinicCandidate =
		handleOpenReadyInClinicPrompt &&
		(order.status === "sent" || order.status === "sent_to_lab" || order.status === "in_progress");

	return (
		<div className="flex items-center gap-2 pt-2 border-t border-[var(--line-subtle)]">
			{isReadyInClinicCandidate ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleOpenReadyInClinicPrompt(order)}
					className="flex-1 min-h-[44px] md:min-h-[32px] h-11 md:h-8 text-[var(--primary-text)] border-[var(--primary)]/30"
					title="Конструкция доставлена курьером в клинику"
					data-testid={`lab-order-ready-in-clinic-btn-${order.id}`}
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
				>
					Готов в клинике
				</DenteButton>
			) : order.status === "ready" || order.status === "ready_in_clinic" ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleOpenPrintOrder(order)}
					className="flex-1 min-h-[44px] md:min-h-[32px] h-11 md:h-8"
					title="Распечатать наряд в лабораторию"
					data-testid={`lab-order-print-ztl1-btn-${order.id}`}
					leftIcon={<Printer className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					Печать наряда
				</DenteButton>
			) : (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => handleOpenTracking(order)}
					className="flex-1 min-h-[44px] md:min-h-[32px] h-11 md:h-8"
					title="Сменить этап или статус изготовления"
					data-testid={`lab-order-stage-status-btn-${order.id}`}
					leftIcon={<Layers className="w-3.5 h-3.5 text-[var(--ink-muted)]" />}
				>
					Этап и статус
				</DenteButton>
			)}

			<DentePopover
				open={isMenuOpen}
				onOpenChange={(next) => setOpenMenuOrderId(next ? (order.id || null) : null)}
				side="top"
				align="end"
				widthPx={232}
				ariaLabel="Вторичные действия с нарядом ЗТЛ"
				trigger={
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="icon-button w-11 md:w-8 h-11 md:h-8 min-w-[44px] md:min-w-[32px] min-h-[44px] md:min-h-[32px] px-0"
						aria-label="Вторичные действия с нарядом ЗТЛ"
						leftIcon={<MoreHorizontal className="w-4 h-4" />}
					/>
				}
			>
				{(close) => (
					<LabOrderCardDropdownMenu
						order={order} handleOpenReadyInClinicPrompt={handleOpenReadyInClinicPrompt}
						handlePayFromCashbox={handlePayFromCashbox} handleMarkInstalled={handleMarkInstalled}
						handleOpenTracking={handleOpenTracking} handleView3DScan={handleView3DScan}
						handleAttach3DScan={handleAttach3DScan} handleAttachBitePhoto={handleAttachBitePhoto}
						handleTechnicianComment={handleTechnicianComment} handleRepeatFitting={handleRepeatFitting}
						handleReclamation={handleReclamation} handleOpenEditOrder={handleOpenEditOrder}
						copyPortalLink={copyPortalLink}
						onCloseMenu={() => {
							close();
							setOpenMenuOrderId(null);
						}}
					/>
				)}
			</DentePopover>
		</div>
	);
}
