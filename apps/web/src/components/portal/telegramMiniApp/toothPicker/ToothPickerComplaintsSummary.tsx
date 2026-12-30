import type React from "react";
import { ArrowRight, Flame, Trash2, Zap } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import type { ToothComplaint } from "./toothPickerTypes.js";
import { getToothAnatomicalTitle, TOOTH_COMPLAINT_CATALOG } from "./toothPickerTypes.js";

export interface ToothPickerComplaintsSummaryProps {
	readonly selectedComplaints: readonly ToothComplaint[];
	readonly onRemoveComplaint: (toothNumber: number) => void;
	readonly onProceedToBooking?: (() => void) | undefined;
}

export function ToothPickerComplaintsSummary({
	selectedComplaints,
	onRemoveComplaint,
	onProceedToBooking,
}: ToothPickerComplaintsSummaryProps): React.JSX.Element | null {
	if (selectedComplaints.length === 0) return null;

	return (
		<div className="tg-complaints-summary">
			<div className="flex items-center justify-between mb-2">
				<div className="text-xs font-bold text-[var(--tg-text)] flex items-center gap-1.5">
					<Flame size={14} className="text-[var(--bad-fg)]" />
					<span>Отмеченные зубы ({selectedComplaints.length}):</span>
				</div>
				<span className="text-[11px] text-[var(--tg-accent-fg)] font-semibold">Готово к передаче врачу</span>
			</div>

			<div className="space-y-1.5">
				{selectedComplaints.map((c) => {
					const catalogItem = TOOTH_COMPLAINT_CATALOG.find((item) => item.id === c.complaintType);
					const toothInfo = getToothAnatomicalTitle(c.toothNumber);
					return (
						<div
							key={c.toothNumber}
							className="flex items-center justify-between p-2 rounded-xl bg-[var(--tg-card-inner)] border border-[var(--tg-border)] text-xs"
						>
							<div className="flex items-center gap-2 min-w-0">
								<div className="w-7 h-7 rounded-lg bg-[var(--teal-soft)] text-[var(--tg-accent-fg)] font-bold flex items-center justify-center text-xs flex-shrink-0 border border-[var(--teal-border)]">
									{c.toothNumber}
								</div>
								<div className="min-w-0">
									<div className="font-semibold text-[var(--tg-text)] truncate flex items-center gap-1">
										<span>Зуб {c.toothNumber}</span>
										<span className="text-[10px] text-[var(--tg-text-muted)]">({toothInfo.name})</span>
									</div>
									<div className="text-[11px] text-[var(--tg-accent-fg)] font-medium flex items-center gap-1">
										<span>{catalogItem?.label}</span>
										{c.cito && (
											<span className="inline-flex items-center gap-0.5 text-[10px] bg-[var(--bad-bg)] text-[var(--bad-fg)] px-1.5 py-0.5 rounded font-bold border border-[var(--bad-fg)]/30">
												<Zap size={10} aria-hidden="true" />Срочно
											</span>
										)}
									</div>
								</div>
							</div>

							<DenteButton
								variant="ghost"
								size="sm"
								className="text-[var(--ink-muted)] hover:text-[var(--danger)] ml-2 shrink-0"
								onClick={() => onRemoveComplaint(c.toothNumber)}
								title="Удалить жалобу"
								aria-label="Удалить жалобу"
							>
								<Trash2 size={14} />
							</DenteButton>
						</div>
					);
				})}
			</div>

			{onProceedToBooking && (
				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					className="mt-3"
					onClick={onProceedToBooking}
					rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
				>
					Записаться к врачу с жалобами на зубы
				</DenteButton>
			)}
		</div>
	);
}
