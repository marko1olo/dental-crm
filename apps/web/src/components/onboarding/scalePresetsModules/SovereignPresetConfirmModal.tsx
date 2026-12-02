import React from "react";
import { Check, CheckCircle2, Clock } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import type { SovereignPresetDefinition } from "./scalePresetsTypesAndConstants";

export interface SovereignPresetConfirmModalProps {
	readonly confirmingPreset: SovereignPresetDefinition | null;
	readonly isApplying: boolean;
	readonly onClose: () => void;
	readonly onConfirm: (preset: SovereignPresetDefinition) => void;
}

export const SovereignPresetConfirmModal: React.FC<SovereignPresetConfirmModalProps> = React.memo(({
	confirmingPreset,
	isApplying,
	onClose,
	onConfirm,
}) => {
	if (!confirmingPreset) return null;
	const Icon = confirmingPreset.icon;

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs"
			data-testid="scale-preset-confirm-modal"
		>
			<div
				className="bg-[var(--paper)] border border-[var(--line)] rounded-2xl p-5 max-w-md w-full shadow-2xl space-y-4 animate-in fade-in zoom-in-95 duration-150"
				role="dialog"
				aria-modal="true"
				aria-labelledby="confirm-scale-preset-title"
			>
				<div className="flex items-start gap-3">
					<div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
						<Icon size={22} aria-hidden="true" />
					</div>
					<div className="flex-1">
						<h3
							id="confirm-scale-preset-title"
							className="m-0 text-base font-bold text-[var(--ink)] leading-snug"
						>
							Применить пресет «{confirmingPreset.title}»?
						</h3>
						<p className="m-0 mt-1 text-xs text-[var(--muted)]">
							{confirmingPreset.recommendationText}
						</p>
					</div>
				</div>

				<div className="p-3 rounded-xl bg-[var(--line)]/30 border border-[var(--line)] space-y-2">
					<div className="text-xs font-semibold text-[var(--ink)] flex items-center justify-between">
						<span>Оптимизация кресел:</span>
						<span className="text-[var(--primary)] font-bold">
							{confirmingPreset.chairsCountText}
						</span>
					</div>
					<ul className="text-xs text-[var(--muted)] space-y-1.5 pl-0 list-none m-0">
						{confirmingPreset.features.slice(0, 3).map((f, i) => (
							<li key={i} className="flex items-center gap-2">
								<CheckCircle2 size={13} className="text-[var(--primary)] shrink-0" aria-hidden="true" />
								<span>{f}</span>
							</li>
						))}
					</ul>
				</div>

				<div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						onClick={onClose}
						disabled={isApplying}
						data-testid="cancel-preset-modal-btn"
					>
						Отмена
					</DenteButton>
					<DenteButton
						variant="primary"
						size="md"
						type="button"
						onClick={() => onConfirm(confirmingPreset)}
						loading={isApplying}
						data-testid="confirm-preset-modal-btn"
					>
						{isApplying ? (
							<>
								<Clock size={14} className="animate-spin" aria-hidden="true" />
								Применение...
							</>
						) : (
							<>
								<Check size={14} aria-hidden="true" />
								Применить пресет
							</>
						)}
					</DenteButton>
				</div>
			</div>
		</div>
	);
});

SovereignPresetConfirmModal.displayName = "SovereignPresetConfirmModal";
