import React from "react";
import { Box, Link, MessageSquare, Printer } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import type { DentalLabOrderData } from "../../labMath";

export interface MobileSheetSecondaryActionsProps {
	order: DentalLabOrderData;
	onPrintOrder: (order: DentalLabOrderData) => void;
	onTechnicianComment: (order: DentalLabOrderData) => void;
	onAttachScan: (order: DentalLabOrderData) => void;
	copyPortalLink: (token?: string) => void;
	onClose: () => void;
}

export function MobileSheetSecondaryActions({
	order, onPrintOrder, onTechnicianComment, onAttachScan, copyPortalLink, onClose,
}: MobileSheetSecondaryActionsProps): React.JSX.Element {
	return (
		<div className="mobile-lab-secondary-actions">
			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={() => { onClose(); onPrintOrder(order); }}
				className="mobile-lab-secondary-btn justify-start"
				data-testid="mobile-sheet-print-btn"
				leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text)]" />}
			>
				Печать наряда ЗТЛ (Бланк)
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={() => { onClose(); onTechnicianComment(order); }}
				className="mobile-lab-secondary-btn justify-start"
				data-testid="mobile-sheet-comment-btn"
				leftIcon={<MessageSquare className="w-4 h-4 text-amber-500" />}
			>
				Комментарий технику
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={() => { onClose(); onAttachScan(order); }}
				className="mobile-lab-secondary-btn justify-start"
				data-testid="mobile-sheet-scan-btn"
				leftIcon={<Box className="w-4 h-4 text-sky-500" />}
			>
				Прикрепить 3D-скан
			</DenteButton>

			<DenteButton
				type="button"
				variant="secondary"
				size="lg"
				onClick={() => {
					onClose();
					const token = order.secureToken || order.portalToken || undefined;
					copyPortalLink(token);
				}}
				className="mobile-lab-secondary-btn justify-start"
				data-testid="mobile-sheet-portal-link-btn"
				leftIcon={<Link className="w-4 h-4 text-[var(--ink-muted)]" />}
			>
				Ссылка на веб-портал техника
			</DenteButton>
		</div>
	);
}
