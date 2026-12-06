import React, { useEffect, useState } from "react";
import { AlertTriangle, Check } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { ResponsiveModalSurface } from "../../ui";
import type {
	SovereignPresetDefinition,
	SovereignPresetId,
} from "./scalePresetsTypesAndConstants";

export interface SovereignPresetConfirmModalProps {
	readonly confirmingPreset: SovereignPresetDefinition | null;
	readonly currentPresetId?: SovereignPresetId | undefined;
	readonly isApplying: boolean;
	readonly onClose: () => void;
	readonly onConfirm: (
		preset: SovereignPresetDefinition,
		confirmResetExtraChairs: boolean,
	) => void;
}

export const SovereignPresetConfirmModal: React.FC<SovereignPresetConfirmModalProps> =
	React.memo(
		({
			confirmingPreset,
			currentPresetId,
			isApplying,
			onClose,
			onConfirm,
		}) => {
			const isDownsizingToSolo =
				confirmingPreset?.id === "solo_doctor" &&
				currentPresetId !== undefined &&
				currentPresetId !== "solo_doctor";

			const [resetExtraChairsConfirmed, setResetExtraChairsConfirmed] =
				useState<boolean>(false);
			const [confirmWarning, setConfirmWarning] = useState<boolean>(false);

			useEffect(() => {
				setResetExtraChairsConfirmed(false);
				setConfirmWarning(false);
			}, [confirmingPreset?.id]);

			if (!confirmingPreset) return null;

			const Icon = confirmingPreset.icon;

			const handleConfirmClick = () => {
				if (isDownsizingToSolo && !resetExtraChairsConfirmed) {
					setConfirmWarning(true);
					showToast(
						"Подтвердите архивацию дополнительных кресел перед переходом в режим одиночного кабинета",
						"warning",
					);
					return;
				}
				onConfirm(
					confirmingPreset,
					isDownsizingToSolo ? resetExtraChairsConfirmed : true,
				);
			};

			return (
				<ResponsiveModalSurface
					open={Boolean(confirmingPreset)}
					onClose={onClose}
					size="md"
					testId="scale-preset-confirm-modal"
					title={`Переключить формат: ${confirmingPreset.title}`}
					subtitle={confirmingPreset.subtitle}
					cancelLabel="Отмена"
					primaryAction={{
						label: isApplying ? "Применение..." : "Подтвердить и применить",
						onClick: handleConfirmClick,
						loading: isApplying,
						variant: "primary",
					}}
				>
					<div className="space-y-4">
						<div className="flex items-start gap-3 p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
							<div className="w-10 h-10 rounded-xl bg-[var(--primary-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
								<Icon className="w-5 h-5" />
							</div>
							<div className="min-w-0 space-y-1">
								<div className="text-sm font-semibold text-[var(--ink)]">
									{confirmingPreset.chairsCountText}
								</div>
								<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
									{confirmingPreset.recommendationText}
								</p>
							</div>
						</div>

						<div className="space-y-2">
							<div className="text-xs font-semibold text-[var(--ink)]">
								Что изменится в рабочем пространстве:
							</div>
							<ul className="m-0 p-0 list-none space-y-1.5">
								{confirmingPreset.features.map((feature) => (
									<li
										key={feature}
										className="flex items-start gap-2 text-xs text-[var(--ink-muted)]"
									>
										<Check className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0 mt-0.5" />
										<span>{feature}</span>
									</li>
								))}
							</ul>
						</div>

						{isDownsizingToSolo && (
							<div
								className={[
									"p-3.5 rounded-xl border space-y-2.5 transition-colors",
									confirmWarning
										? "border-[var(--bad-fg)] bg-[var(--bad-bg)]"
										: "border-amber-500/40 bg-amber-500/10",
								].join(" ")}
							>
								<div className="flex items-start gap-2">
									<AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
									<div className="text-xs text-[var(--ink)] leading-relaxed">
										<strong className="font-semibold">
											Переход в режим одиночного кабинета:
										</strong>{" "}
										если в расписании сейчас активно больше одного кресла, лишние
										кресла будут переведены в архив (история визитов сохранится).
									</div>
								</div>
								<label className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-[var(--ink)] min-h-[44px]">
									<input
										type="checkbox"
										checked={resetExtraChairsConfirmed}
										onChange={(e) => {
											setResetExtraChairsConfirmed(e.target.checked);
											if (e.target.checked) setConfirmWarning(false);
										}}
										className="h-4 w-4 rounded border-[var(--line)] text-[var(--primary)] focus:ring-[var(--primary)] shrink-0"
										data-testid="checkbox-confirm-reset-chairs"
									/>
									<span>
										Подтверждаю архивацию дополнительных кресел при переключении
									</span>
								</label>
							</div>
						)}
					</div>
				</ResponsiveModalSurface>
			);
		},
	);

SovereignPresetConfirmModal.displayName = "SovereignPresetConfirmModal";
