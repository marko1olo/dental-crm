import React from "react";
import type { Appointment } from "@dental/shared";
import { ArrowLeftRight, AlertTriangle } from "lucide-react";
import { DenteButton, ResponsiveModalSurface } from "../../ui";

export interface ScheduleSwapPreviewModalProps {
	isOpen: boolean;
	sourceAppointment: Appointment | null;
	targetAppointment: Appointment | null;
	sourceLabel: string;
	targetLabel: string;
	sourceTimeRange: string;
	targetTimeRange: string;
	conflictWarning?: string | null | undefined;
	isSubmitting?: boolean;
	onConfirm: () => void;
	onClose: () => void;
}

export function ScheduleSwapPreviewModal({
	isOpen,
	sourceAppointment,
	targetAppointment,
	sourceLabel,
	targetLabel,
	sourceTimeRange,
	targetTimeRange,
	conflictWarning,
	isSubmitting = false,
	onConfirm,
	onClose,
}: ScheduleSwapPreviewModalProps) {
	if (!isOpen || !sourceAppointment || !targetAppointment) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Поменять приёмы местами"
			size="md"
			testId="schedule-swap-preview-modal"
			footer={
				<div className="flex items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onClose}
						data-testid="schedule-swap-cancel-btn"
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={isSubmitting}
						onClick={onConfirm}
						leftIcon={<ArrowLeftRight size={15} className="text-current shrink-0" aria-hidden="true" />}
						data-testid="schedule-swap-confirm-btn"
					>
						Поменять местами
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-4 text-sm">
				<p className="text-xs text-[var(--muted)]">
					Проверьте новое время для обоих пациентов перед подтверждением обмена слотами:
				</p>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
						<div className="text-[11px] font-semibold text-[var(--muted)]">Приём 1</div>
						<div className="font-semibold text-[var(--ink)] truncate">{sourceLabel}</div>
						<div className="text-xs text-[var(--muted)]">
							Было: <span className="font-mono text-[var(--ink)]">{sourceTimeRange}</span>
						</div>
						<div className="text-xs text-[var(--primary-text)] font-semibold">
							Станет: <span className="font-mono">{targetTimeRange}</span>
						</div>
					</div>

					<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
						<div className="text-[11px] font-semibold text-[var(--muted)]">Приём 2</div>
						<div className="font-semibold text-[var(--ink)] truncate">{targetLabel}</div>
						<div className="text-xs text-[var(--muted)]">
							Было: <span className="font-mono text-[var(--ink)]">{targetTimeRange}</span>
						</div>
						<div className="text-xs text-[var(--primary-text)] font-semibold">
							Станет: <span className="font-mono">{sourceTimeRange}</span>
						</div>
					</div>
				</div>

				{conflictWarning && (
					<div className="rounded-xl bg-[var(--paper)]">
						<div
							className="p-2.5 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-xs text-[var(--warn-fg)] flex items-start gap-2"
							role="alert"
						>
							<AlertTriangle size={15} className="shrink-0 mt-0.5 text-current" aria-hidden="true" />
							<span>{conflictWarning}</span>
						</div>
					</div>
				)}
			</div>
		</ResponsiveModalSurface>
	);
}
