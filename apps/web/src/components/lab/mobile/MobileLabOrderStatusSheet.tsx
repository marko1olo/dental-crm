import React, { useEffect } from "react";
import { Layers } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DentalLabStageTrackingTimeline } from "../DentalLabStageTrackingTimeline";
import type { DentalLabOrderData } from "../labMath";
import { MobileSheetHeader } from "./statusSheetModules/MobileSheetHeader";
import { MobileSheetSummary } from "./statusSheetModules/MobileSheetSummary";
import { MobileSheetStatusButtons } from "./statusSheetModules/MobileSheetStatusButtons";
import { MobileSheetSecondaryActions } from "./statusSheetModules/MobileSheetSecondaryActions";

export interface MobileLabOrderStatusSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly order: DentalLabOrderData | null;
	readonly onStatusChange: (orderId: string, newStatus: string) => void;
	readonly onPrintOrder: (order: DentalLabOrderData) => void;
	readonly onTechnicianComment: (order: DentalLabOrderData) => void;
	readonly onAttachScan: (order: DentalLabOrderData) => void;
	readonly onReclamation: (order: DentalLabOrderData) => void;
	readonly copyPortalLink: (token?: string) => void;
	readonly onOpenTracking?: ((order: DentalLabOrderData) => void) | undefined;
	readonly disablePortal?: boolean | undefined;
}

export const MobileLabOrderStatusSheet: React.FC<MobileLabOrderStatusSheetProps> = React.memo(
	function MobileLabOrderStatusSheet({
		isOpen, onClose, order, onStatusChange, onPrintOrder,
		onTechnicianComment, onAttachScan, onReclamation, copyPortalLink, onOpenTracking,
	}) {
		useEffect(() => {
			if (isOpen) {
				document.body.style.overflow = "hidden";
			} else {
				document.body.style.overflow = "";
			}
			return () => {
				document.body.style.overflow = "";
			};
		}, [isOpen]);

		if (!isOpen || !order) return null;

		const currentStatus = (order.status || "").toLowerCase();

		return (
			<div
				className="mobile-lab-sheet-backdrop"
				onClick={onClose}
				role="dialog"
				aria-modal="true"
				aria-label="Смена статуса наряда ЗТЛ"
				data-testid="mobile-lab-order-status-sheet"
			>
				<div className="mobile-lab-sheet-surface rounded-t-[24px]" onClick={(e) => e.stopPropagation()}>
					<MobileSheetHeader order={order} onClose={onClose} />
					<div className="mobile-lab-sheet-body">
						<MobileSheetSummary order={order} />
						<DentalLabStageTrackingTimeline order={order} compact={true} />
						<MobileSheetStatusButtons
							order={order} currentStatus={currentStatus}
							onStatusChange={onStatusChange} onReclamation={onReclamation} onClose={onClose}
						/>
						{onOpenTracking && (
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								fullWidth
								onClick={() => {
									onClose();
									onOpenTracking(order);
								}}
								data-testid="mobile-lab-open-tracking-drawer-btn"
								leftIcon={<Layers className="w-4 h-4 shrink-0" />}
								className="min-h-[44px]"
							>
								Позиции, журнал и паспорт
							</DenteButton>
						)}
						<MobileSheetSecondaryActions
							order={order} onPrintOrder={onPrintOrder} onTechnicianComment={onTechnicianComment}
							onAttachScan={onAttachScan} copyPortalLink={copyPortalLink} onClose={onClose}
						/>
					</div>
				</div>
			</div>
		);
	},
);
