import React from "react";
import { Check, CheckCircle2, ChevronRight, RotateCcw, Sparkles } from "lucide-react";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatCompactMinorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { DenteButton } from "../../../ui/index.js";
import type { DentalLabOrderData } from "../../labMath";

export interface MobileSheetStatusButtonsProps {
	order: DentalLabOrderData;
	currentStatus: string;
	onStatusChange: (orderId: string, newStatus: string) => void;
	onReclamation: (order: DentalLabOrderData) => void;
	onClose: () => void;
}

export function MobileSheetStatusButtons({
	order, currentStatus, onStatusChange, onReclamation, onClose,
}: MobileSheetStatusButtonsProps): React.JSX.Element {
	const clinicLocale = useClinicLocale();
	const zeroLabel = formatCompactMinorDisplayMoney(0n, {
		currencyCode: clinicLocale.currencyCode,
		locale: clinicLocale.staffUiLocale,
	});
	const orderId = order.id;

	return (
		<div className="space-y-1.5">
			<div className="text-[11px] font-semibold text-[var(--ink-muted)] px-1">
				Сменить статус наряда:
			</div>
			<div className="mobile-lab-status-grid">
				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={() => { if (orderId) onStatusChange(orderId, "ready_in_clinic"); onClose(); }}
					className={`mobile-lab-status-action-btn justify-between variant-ready ${
						currentStatus === "ready" || currentStatus === "ready_in_clinic" || currentStatus === "shipped"
							? "is-active ring-2 ring-[var(--primary)] font-black" : ""
					}`}
					data-testid="mobile-status-btn-ready-in-clinic"
				>
					<div className="flex items-center gap-2.5">
						<CheckCircle2 size={18} className="text-[var(--primary-text)]" />
						<span>Принят в клинику</span>
					</div>
					<ChevronRight size={16} className="text-[var(--ink-muted)]" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={() => { if (orderId) onStatusChange(orderId, "fitting"); onClose(); }}
					className={`mobile-lab-status-action-btn justify-between variant-fitting ${
						currentStatus === "fitting" || currentStatus === "try_in"
							? "is-active ring-2 ring-[var(--primary)] font-black" : ""
					}`}
					data-testid="mobile-status-btn-fitting"
				>
					<div className="flex items-center gap-2.5">
						<Sparkles size={18} className="text-[var(--ink-muted)]" />
						<span>Передан на примерку</span>
					</div>
					<ChevronRight size={16} className="text-[var(--ink-muted)]" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={() => { onClose(); onReclamation(order); }}
					className="mobile-lab-status-action-btn justify-between variant-correction"
					data-testid="mobile-status-btn-correction"
				>
					<div className="flex items-center gap-2.5">
						<RotateCcw size={18} className="text-[var(--danger)]" />
						<span>{`Отправить на переделку (${zeroLabel})`}</span>
					</div>
					<ChevronRight size={16} className="text-[var(--ink-muted)]" />
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="lg"
					onClick={() => { if (orderId) onStatusChange(orderId, "completed"); onClose(); }}
					className={`mobile-lab-status-action-btn justify-between variant-completed ${
						currentStatus === "completed" ? "is-active ring-2 ring-[var(--primary)] font-black" : ""
					}`}
					data-testid="mobile-status-btn-completed"
				>
					<div className="flex items-center gap-2.5">
						<Check size={18} className="text-[var(--primary-text)]" />
						<span>Зафиксирован в полости рта</span>
					</div>
					<ChevronRight size={16} className="text-[var(--ink-muted)]" />
				</DenteButton>
			</div>
		</div>
	);
}
