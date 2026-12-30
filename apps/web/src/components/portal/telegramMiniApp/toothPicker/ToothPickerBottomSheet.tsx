import type React from "react";
import { Check, HeartPulse, Trash2, X, Zap } from "lucide-react";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteInput } from "../../../ui/DenteInput";
import type { ToothComplaintType } from "./toothPickerTypes.js";
import { getToothAnatomicalTitle, TOOTH_COMPLAINT_CATALOG } from "./toothPickerTypes.js";

export interface ToothPickerBottomSheetProps {
	readonly toothNumber: number;
	readonly activeComplaintType: ToothComplaintType;
	readonly onSelectComplaintType: (t: ToothComplaintType) => void;
	readonly painLevel: number;
	readonly onSelectPainLevel: (lvl: number) => void;
	readonly notes: string;
	readonly onChangeNotes: (notes: string) => void;
	readonly hasExistingComplaint: boolean;
	readonly onClose: () => void;
	readonly onConfirm: () => void;
	readonly onDelete: () => void;
}

export function ToothPickerBottomSheet({
	toothNumber,
	activeComplaintType,
	onSelectComplaintType,
	painLevel,
	onSelectPainLevel,
	notes,
	onChangeNotes,
	hasExistingComplaint,
	onClose,
	onConfirm,
	onDelete,
}: ToothPickerBottomSheetProps): React.JSX.Element {
	const toothInfo = getToothAnatomicalTitle(toothNumber);

	return (
		<div className="tg-sheet-backdrop" onClick={onClose}>
			<div className="tg-bottom-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
				<div className="tg-sheet-handle" />
				<div className="tg-sheet-header">
					<div className="flex items-center gap-2.5">
						<div className="w-10 h-10 rounded-xl bg-[var(--teal-soft)] text-[var(--tg-accent-fg)] font-extrabold flex items-center justify-center text-base border border-[var(--teal-border)]">
							{toothNumber}
						</div>
						<div>
							<div className="text-base font-bold text-[var(--tg-text)]">Зуб #{toothNumber}</div>
							<div className="text-xs text-[var(--tg-text-muted)]">{toothInfo.name} • {toothInfo.archName}</div>
						</div>
					</div>
					<DenteButton variant="ghost" size="sm" className="rounded-full" onClick={onClose} aria-label="Закрыть">
						<X size={18} />
					</DenteButton>
				</div>

				<div className="tg-sheet-body">
					<div className="text-xs font-bold text-[var(--tg-text)] mb-2 tracking-wide">Что вас беспокоит в этом зубе?</div>
					<div className="space-y-2">
						{TOOTH_COMPLAINT_CATALOG.map((item) => {
							const isSelected = activeComplaintType === item.id;
							const Icon = item.icon;
							return (
								<DenteButton key={item.id} variant="secondary" size="md" fullWidth className={`tg-symptom-card h-auto justify-between text-left ${isSelected ? "selected" : ""}`} onClick={() => onSelectComplaintType(item.id)}>
									<div className="flex items-start gap-2.5 min-w-0">
										<div className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${isSelected ? "bg-[var(--primary)] text-[var(--primary-fg)]" : "bg-[var(--tg-border)] text-[var(--tg-text)]"}`}>
											<Icon size={16} />
										</div>
										<div className="text-left min-w-0">
											<div className="text-xs font-bold text-[var(--tg-text)] flex items-center gap-1.5">
												<span>{item.label}</span>
												{item.cito && <span className="inline-flex items-center gap-0.5 text-[10px] bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30 px-1.5 py-0.5 rounded font-bold"><Zap size={10} aria-hidden="true" />Срочно</span>}
											</div>
											<div className="text-[11px] text-[var(--tg-text-muted)] leading-tight mt-0.5">{item.description}</div>
										</div>
									</div>
									{isSelected && <div className="w-5 h-5 rounded-full bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center flex-shrink-0"><Check size={13} strokeWidth={3} /></div>}
								</DenteButton>
							);
						})}
					</div>

					<div className="mt-4 pt-3 border-t border-[var(--tg-border)]">
						<div className="flex items-center justify-between text-xs text-[var(--tg-text)] mb-2">
							<span className="font-semibold flex items-center gap-1"><HeartPulse size={14} className="text-[var(--bad-fg)]" /><span>Интенсивность боли:</span></span>
							<span className="font-bold text-[var(--primary-text)]">
								{painLevel === 1 && "1 — Лёгкий дискомфорт"}{painLevel === 2 && "2 — Терпимая боль"}{painLevel === 3 && "3 — Умеренная боль"}{painLevel === 4 && "4 — Сильная боль"}{painLevel === 5 && "5 — Нестерпимая острая боль!"}
							</span>
						</div>
						<div className="flex gap-1.5">
							{[1, 2, 3, 4, 5].map((lvl) => (
								<DenteButton
									key={lvl}
									variant={painLevel >= lvl ? (lvl >= 4 ? "destructive" : "primary") : "secondary"}
									size="sm"
									className="flex-1 font-extrabold"
									onClick={() => onSelectPainLevel(lvl)}
								>
									{lvl}
								</DenteButton>
							))}
						</div>
					</div>

					<div className="mt-3">
						<DenteInput
							label="Дополнительный комментарий врачу (необязательно):"
							type="text"
							placeholder="Например: болит уже 3 дня, реагирует на горячий чай"
							value={notes}
							onChange={(e) => onChangeNotes(e.target.value)}
							className="bg-[var(--tg-card-inner)] border-[var(--tg-border)] rounded-xl text-xs text-[var(--tg-text)] placeholder:text-[var(--tg-text-muted)]"
						/>
					</div>

					<div className="mt-4 pt-2 space-y-2">
						<DenteButton
							variant="primary"
							size="md"
							fullWidth
							onClick={onConfirm}
							leftIcon={<Check className="w-4 h-4 shrink-0" />}
						>
							Сохранить жалобу на зуб #{toothNumber}
						</DenteButton>
						{hasExistingComplaint && (
							<DenteButton
								variant="destructive-ghost"
								size="md"
								fullWidth
								onClick={onDelete}
								leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0" />}
							>
								Удалить жалобу с этого зуба
							</DenteButton>
						)}
					</div>
				</div>
			</div>
		</div>
	);
}
