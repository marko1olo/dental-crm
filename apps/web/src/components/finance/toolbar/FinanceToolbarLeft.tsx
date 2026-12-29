import React from "react";
import type { Patient } from "@dental/shared";
import { Info } from "lucide-react";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { useModalOrchestratorStore } from "../../../store/modalOrchestratorStore";
import { DenteButton } from "../../ui";

export interface FinanceToolbarLeftProps {
	readonly documentPatient: Patient | null;
	readonly isCashShiftOpen: boolean;
	readonly onToggleCashShift: () => void;
	readonly isShiftOpen: boolean;
}

function formatPatientToolbarName(fullName: string | null | undefined, useShort: boolean): string {
	const raw = fullName?.trim();
	if (!raw) return "пациент не выбран";
	if (!useShort) return raw;
	const parts = raw.split(/\s+/).filter(Boolean);
	if (parts.length < 2) return raw;
	const firstInitial = parts[1]?.[0] ? `${parts[1][0].toUpperCase()}.` : "";
	const secondInitial = parts[2]?.[0] ? `${parts[2][0].toUpperCase()}.` : "";
	return [parts[0], firstInitial, secondInitial].filter(Boolean).join(" ");
}

export function FinanceToolbarLeft({
	documentPatient,
	isCashShiftOpen,
	onToggleCashShift,
	isShiftOpen,
}: FinanceToolbarLeftProps): React.JSX.Element {
	const isCompactScreen = useIsMobile(640);
	const isTabletOrSmaller = useIsMobile(1024);
	const shiftLabel = isShiftOpen ? "Смена открыта" : "Смена закрыта";
	const displayPatientName = formatPatientToolbarName(documentPatient?.fullName, isTabletOrSmaller);

	return (
		<div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
			<span className="text-xs sm:text-sm font-bold text-[var(--ink)] shrink-0 whitespace-nowrap">
				{isTabletOrSmaller ? "Оплаты" : "Оплаты и план"}
			</span>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() =>
					useModalOrchestratorStore.getState().openStudio({
						kind: "knowledge_base",
						initialTab: "cashbox",
					})
				}
				className="w-6 h-6 min-w-[24px] min-h-[24px] max-[769px]:w-11 max-[769px]:h-11 max-[769px]:min-w-[44px] max-[769px]:min-h-[44px] p-0 text-[var(--ink-muted)] hover:text-[var(--primary)] shrink-0"
				title="Оплата частями и возврат · Разделите сумму между наличными, картой, СБП и депозитом. Физлицам ИНН не нужен."
				aria-label="Подсказка по разделу оплат"
				data-testid="btn-finance-hint-info"
				leftIcon={<Info className="w-3.5 h-3.5 shrink-0" />}
			/>
			{!isCompactScreen && (
				<span
					className="text-xs text-[var(--muted)] min-w-0 truncate font-normal"
					title={documentPatient?.fullName ?? "пациент не выбран"}
				>
					{displayPatientName}
				</span>
			)}
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onToggleCashShift}
				className={`border-0 shadow-none rounded-full px-2.5 h-6 min-h-[24px] max-[769px]:min-h-[44px] max-[769px]:h-11 text-xs font-medium shrink-0 ${
					isShiftOpen
						? "bg-[var(--ok-bg,rgba(16,185,129,0.12))] text-[var(--ok-fg,#047857)]"
						: isCashShiftOpen
							? "bg-[var(--teal-surface,rgba(13,148,136,0.1))] text-[var(--teal-text,var(--primary))]"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)]"
				}`}
				title={
					isCashShiftOpen
						? "Скрыть панель кассовой смены"
						: "Открыть управление кассовой сменой"
				}
				aria-expanded={isCashShiftOpen}
				data-testid="btn-toggle-cash-shift"
				leftIcon={
					<span
						className={`inline-block align-middle w-2 h-2 rounded-full shrink-0 ${
							isShiftOpen ? "bg-emerald-500" : "bg-[var(--muted)]"
						}`}
						aria-hidden="true"
					/>
				}
			>
				{shiftLabel}
			</DenteButton>
		</div>
	);
}
