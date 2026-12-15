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
		<div className="pc-quick-actions-bar max-md:!grid max-md:!grid-cols-4 max-md:!gap-1.5 max-md:w-full" aria-label="Быстрые действия">
			<DenteButton
				variant="primary"
				size="md"
				multiline
				className="pc-quick-action-btn max-md:!flex-col max-md:!gap-0.5 max-md:!px-1 max-md:!py-1.5 max-md:!min-h-[44px] max-md:w-full max-md:!text-[11px]"
				onClick={onOpenBooking}
				data-testid="quick-action-book"
				leftIcon={<CalendarPlus className="w-4 h-4 shrink-0" />}
			>
				<span className="hidden sm:inline">Записаться онлайн</span>
				<span className="sm:hidden">Запись</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				className="pc-quick-action-btn max-md:!flex-col max-md:!gap-0.5 max-md:!px-1 max-md:!py-1.5 max-md:!min-h-[44px] max-md:w-full max-md:!text-[11px]"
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
				<span className="hidden sm:inline">Оплатить счёт</span>
				<span className="sm:hidden">Оплата</span>
				{(summary.unpaidInvoicesCount ?? 0) > 0 && (
					<span className="pc-tab-counter max-md:hidden">{summary.unpaidInvoicesCount}</span>
				)}
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				className="pc-quick-action-btn max-md:!flex-col max-md:!gap-0.5 max-md:!px-1 max-md:!py-1.5 max-md:!min-h-[44px] max-md:w-full max-md:!text-[11px]"
				leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
				onClick={() => onOpenTab("plans")}
				data-testid="quick-action-plan"
			>
				<span className="hidden sm:inline">Мой план лечения</span>
				<span className="sm:hidden">План</span>
			</DenteButton>

			<DenteButton
				variant="secondary"
				size="md"
				multiline
				className="pc-quick-action-btn max-md:!flex-col max-md:!gap-0.5 max-md:!px-1 max-md:!py-1.5 max-md:!min-h-[44px] max-md:w-full max-md:!text-[11px]"
				leftIcon={<Heart className="w-4 h-4 shrink-0" />}
				onClick={onOpenCareMemo}
				data-testid="quick-action-care"
			>
				<span className="hidden sm:inline">Памятка после приёма</span>
				<span className="sm:hidden">Памятка</span>
			</DenteButton>
		</div>
	);
};
