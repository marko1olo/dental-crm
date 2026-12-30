import React from "react";
import { X } from "lucide-react";
import { DenteButton } from "../../../ui/index.js";
import { formatLabOrderCode } from "../../ordersView/constants";
import type { DentalLabOrderData } from "../../labMath";

export interface MobileSheetHeaderProps {
	order: DentalLabOrderData;
	onClose: () => void;
}

export function MobileSheetHeader({ order, onClose }: MobileSheetHeaderProps): React.JSX.Element {
	const orderNumDisplay = formatLabOrderCode(order, { prefix: "#", length: 8, emptyLabel: "ЗТЛ" });
	const toothDisplay = order.toothFdi
		? `Зуб ${order.toothFdi}`
		: order.selectedTeeth?.length
			? `Зуб ${order.selectedTeeth.join(", ")}`
			: "Челюсть";

	return (
		<>
			<div className="mobile-lab-drag-handle" />
			<div className="mobile-lab-sheet-header">
				<div className="min-w-0 flex-1">
					<div className="mobile-lab-sheet-title truncate">
						{order.patientName?.trim() || "—"}
					</div>
					<div className="mobile-lab-sheet-subtitle flex items-center gap-2">
						<span className="font-mono font-bold text-[var(--primary-text)]">
							{orderNumDisplay}
						</span>
						<span>•</span>
						<span>{toothDisplay}</span>
					</div>
				</div>
				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={onClose}
					className="mobile-lab-sheet-close-btn mobile-lab-sheet-close px-0"
					aria-label="Закрыть"
					data-testid="mobile-lab-sheet-close-btn"
					leftIcon={<X className="w-4 h-4" />}
				/>
			</div>
		</>
	);
}
