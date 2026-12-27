import React from "react";
import { Calculator, Zap } from "lucide-react";
import { DenteButton } from "../../ui";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";

export interface DoctorShiftPrimaryButtonsProps {
	readonly isShiftOpen: boolean;
	readonly onToggleShift: () => void;
	readonly isChairRental: boolean;
	readonly onOpenPayrollModal: () => void;
	readonly hidePayrollControls?: boolean | undefined;
	readonly hideOpenShiftWhenClosed?: boolean | undefined;
}

export const DoctorShiftPrimaryButtons: React.FC<DoctorShiftPrimaryButtonsProps> = React.memo(({
	isShiftOpen,
	onToggleShift,
	isChairRental,
	onOpenPayrollModal,
	hidePayrollControls = false,
	hideOpenShiftWhenClosed = false,
}) => {
	const showShiftToggleBtn = isShiftOpen || !hideOpenShiftWhenClosed;
	return (
		<>
			{showShiftToggleBtn && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onToggleShift}
					title={isShiftOpen ? "Завершить рабочую смену врача" : "Открыть рабочую смену врача"}
					data-testid="shift-toggle-btn"
					leftIcon={<Zap className={`w-3.5 h-3.5 shrink-0 ${isShiftOpen ? "text-[var(--ink-muted)]" : "text-[var(--primary)]"}`} aria-hidden="true" />}
				>
					<span>{isShiftOpen ? "Завершить смену" : "Открыть смену"}</span>
				</DenteButton>
			)}

			{isChairRental ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={() => {
						const el = document.querySelector<HTMLElement>(
							'[data-testid="input-hourly-rate"], [data-testid="chair-rental-shift-widget"]',
						);
						el?.focus({ preventScroll: true });
						scrollIntoLocalOrWindow(el, { block: "nearest" });
					}}
					title="Перейти к настройке тарифа и условий субаренды кресла"
					data-testid="btn-shift-rental-terms"
					leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Условия аренды</span>
				</DenteButton>
			) : !hidePayrollControls ? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenPayrollModal}
					title="Расчёт зарплаты врачей: подробный расчёт за смену"
					data-testid="btn-shift-open-payroll"
					leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />}
				>
					<span>Расчёт зарплаты</span>
				</DenteButton>
			) : null}
		</>
	);
});

DoctorShiftPrimaryButtons.displayName = "DoctorShiftPrimaryButtons";
