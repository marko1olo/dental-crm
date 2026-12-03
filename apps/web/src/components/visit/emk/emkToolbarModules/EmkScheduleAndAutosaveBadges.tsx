import React from "react";
import { Calendar, Check, Clock } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface EmkScheduleAndAutosaveBadgesProps {
	specialtyFocusNode?: React.ReactNode | undefined;
	followupScheduleNode?: React.ReactNode | undefined;
	handleSchedule: () => void;
	hasUnsavedChanges?: boolean | undefined;
}

export function EmkScheduleAndAutosaveBadges({
	specialtyFocusNode,
	followupScheduleNode,
	handleSchedule,
	hasUnsavedChanges = false,
}: EmkScheduleAndAutosaveBadgesProps) {
	return (
		<div className="flex items-center gap-1.5 shrink-0 ml-auto">
			{specialtyFocusNode && (
				<div className="flex items-center shrink-0" data-testid="emk-specialty-focus-chip">
					{specialtyFocusNode}
				</div>
			)}
			{followupScheduleNode ?? (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleSchedule}
					className="font-bold shadow-2xs hover:border-[var(--teal)]"
					data-testid="btn-schedule-next-stage"
					title="Выбрать ближайшее свободное окно для повторного визита"
					leftIcon={<Calendar className="w-3.5 h-3.5 shrink-0 text-blue-500" />}
				>
					<span className="hidden sm:inline">След. визит</span>
					<span className="sm:hidden">Окна</span>
				</DenteButton>
			)}
			<span
				data-testid="emk-autosave-status-badge"
				className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--muted)] font-medium"
				title={hasUnsavedChanges ? "В черновике есть изменения (автосохранение активно)" : "Все изменения сохранены"}
			>
				{hasUnsavedChanges ? (
					<>
						<Clock size={12} className="text-[var(--muted)] shrink-0 opacity-70" />
						<span>Автосохранение</span>
					</>
				) : (
					<>
						<Check size={13} className="text-emerald-500 shrink-0" />
						<span>Сохранено</span>
					</>
				)}
			</span>
		</div>
	);
}
