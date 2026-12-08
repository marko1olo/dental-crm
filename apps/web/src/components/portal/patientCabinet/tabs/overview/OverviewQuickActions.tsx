import React from "react";
import { CalendarPlus, CheckCircle2, CreditCard, Heart } from "lucide-react";
import { DenteButton } from "../../../../ui/DenteButton";
import type { PatientCabinetSummary, PatientInvoiceItem } from "../../patientCabinetEngine";
import type { PatientCabinetTab } from "../../modal/types.js";

export interface OverviewQuickActionsProps {
	readonly summary: PatientCabinetSummary;
	readonly firstUnpaid: PatientInvoiceItem | undefined;
	readonly onOpenBooking?: (() => void) | undefined;
	readonly onOpenSbpForInvoice: (inv: PatientInvoiceItem) => void;
	readonly onOpenTab: (tab: PatientCabinetTab) => void;
	readonly onOpenCareMemo: () => void;
	readonly onOpenReceptionQr: () => void;
}

export const OverviewQuickActions: React.FC<OverviewQuickActionsProps> = ({
	summary,
	firstUnpaid,
	onOpenBooking,
	onOpenSbpForInvoice,
	onOpenTab,
	onOpenCareMemo,
	onOpenReceptionQr,
}) => {
	return (
		<div className="pc-quick-actions-bar" aria-label="Быстрые действия">
			<DenteButton
				variant="primary"
				size="md"
				className="pc-quick-action-btn"
				onClick={onOpenBooking}
				data-testid="quick-action-book"
				leftIcon={<CalendarPlus className="w-4 h-4 shrink-0" />}
			>
				Записаться онлайн
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				className="pc-quick-action-btn"
				leftIcon={<CreditCard className="w-4 h-4 shrink-0" />}
				onClick={() => {
					if (firstUnpaid) {
						onOpenSbpForInvoice(firstUnpaid);
					} else {
						onOpenTab("invoices");
					}
				}}
				data-testid="quick-action-pay"
			>
				<span>Оплатить счёт</span>
				{(summary.unpaidInvoicesCount ?? 0) > 0 && (
					<span className="pc-tab-counter">{summary.unpaidInvoicesCount}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				className="pc-quick-action-btn"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
				onClick={() => onOpenTab("plans")}
				data-testid="quick-action-plan"
			>
				Мой план лечения
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				className="pc-quick-action-btn"
				leftIcon={<Heart className="w-4 h-4 shrink-0" />}
				onClick={onOpenCareMemo}
				data-testid="quick-action-care"
			>
				Памятка после приёма
			</DenteButton>
		</div>
	);
};
