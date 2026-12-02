import React from "react";
import type { Patient } from "@dental/shared";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { DenteButton } from "../../ui";

export interface FinanceToolbarLeftProps {
	readonly documentPatient: Patient | null;
	readonly isCashShiftOpen: boolean;
	readonly onToggleCashShift: () => void;
	readonly isShiftOpen: boolean;
}

export function FinanceToolbarLeft({
	documentPatient,
	isCashShiftOpen,
	onToggleCashShift,
	isShiftOpen,
}: FinanceToolbarLeftProps): React.JSX.Element {
	const isCompactScreen = useIsMobile(640);
	const shiftLabel = isShiftOpen ? "Смена открыта" : "Смена закрыта";

	return (
		<div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
			<span className="text-xs sm:text-sm font-bold text-[var(--ink)] shrink-0 whitespace-nowrap">
				{isCompactScreen ? "Оплаты" : "Оплаты и план"}
			</span>
			{!isCompactScreen && (
				<span
					className="text-xs text-[var(--muted)] min-w-0 flex-1 truncate font-normal"
					title={documentPatient?.fullName ?? "пациент не выбран"}
				>
					· {documentPatient?.fullName ?? "пациент не выбран"}
				</span>
			)}
			<DenteButton
				type="button"
				variant={isCashShiftOpen ? "secondary" : "ghost"}
				size="sm"
				onClick={onToggleCashShift}
				className={
					isCashShiftOpen
						? "bg-[var(--teal-surface,rgba(13,148,136,0.1))] text-[var(--teal-text,var(--primary))] border-[var(--primary)]/25"
						: ""
				}
				title={
					isCashShiftOpen
						? "Скрыть панель кассовой смены"
						: "Открыть управление кассовой сменой"
				}
				aria-expanded={isCashShiftOpen}
				data-testid="btn-toggle-cash-shift"
			>
				<span
					className={`w-1.5 h-1.5 rounded-full shrink-0 ${
						isShiftOpen ? "bg-emerald-500" : "bg-[var(--ink-muted)]"
					}`}
					aria-hidden="true"
				/>
				<span>{shiftLabel}</span>
			</DenteButton>
		</div>
	);
}
