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
				variant="secondary"
				size="sm"
				onClick={onToggleCashShift}
				className={`rounded-full px-2.5 h-7 min-h-[28px] text-xs font-medium shrink-0 ${
					isShiftOpen
						? "bg-[var(--ok-bg,rgba(16,185,129,0.12))] text-[var(--ok-fg,#047857)] border-[var(--ok-fg,#10b981)]/30"
						: isCashShiftOpen
							? "bg-[var(--teal-surface,rgba(13,148,136,0.1))] text-[var(--teal-text,var(--primary))] border-[var(--primary)]/30"
							: "bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]"
				}`}
				title={
					isCashShiftOpen
						? "Скрыть панель кассовой смены"
						: "Открыть управление кассовой сменой"
				}
				aria-expanded={isCashShiftOpen}
				data-testid="btn-toggle-cash-shift"
			>
				<span
					className={`w-2 h-2 rounded-full shrink-0 ${
						isShiftOpen ? "bg-emerald-500" : "bg-[var(--muted)]"
					}`}
					aria-hidden="true"
				/>
				<span>{shiftLabel}</span>
			</DenteButton>
		</div>
	);
}
