import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useWorkspaceProfileStore } from "../../../hooks/useWorkspaceProfile";
import { buildNonDestructivePresetPlan } from "../../../lib/clinicProfileCatalog";
import { showToast } from "../../GlobalToast";
import { DenteCheckbox, ResponsiveModalSurface } from "../../ui";
import type {
	SovereignPresetDefinition,
	SovereignPresetId,
} from "./scalePresetsTypesAndConstants";

export interface ScalePresetApplyOptions {
	readonly confirmResetExtraChairs: boolean;
	readonly applySchedule: boolean;
	readonly hideUnlistedModules: boolean;
}

export interface SovereignPresetConfirmModalProps {
	readonly confirmingPreset: SovereignPresetDefinition | null;
	readonly currentPresetId?: SovereignPresetId | undefined;
	readonly isApplying: boolean;
	readonly onClose: () => void;
	readonly onConfirm: (
		preset: SovereignPresetDefinition,
		options: ScalePresetApplyOptions,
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

			const workspaceFlags = useWorkspaceProfileStore();
			const [resetExtraChairsConfirmed, setResetExtraChairsConfirmed] =
				useState<boolean>(false);
			const [applySchedule, setApplySchedule] = useState<boolean>(false);
			const [hideUnlistedModules, setHideUnlistedModules] = useState<boolean>(false);
			const [confirmWarning, setConfirmWarning] = useState<boolean>(false);

			useEffect(() => {
				setResetExtraChairsConfirmed(false);
				setApplySchedule(false);
				setHideUnlistedModules(false);
				setConfirmWarning(false);
			}, [confirmingPreset?.id]);

			const previewPlan = useMemo(
				() =>
					confirmingPreset
						? buildNonDestructivePresetPlan(workspaceFlags, confirmingPreset.id, {
								applySchedule,
								hideUnlistedModules,
							})
						: null,
				[confirmingPreset, workspaceFlags, applySchedule, hideUnlistedModules],
			);

			if (!confirmingPreset || !previewPlan) return null;

			const Icon = confirmingPreset.icon;

			const handleConfirmClick = () => {
				if (isDownsizingToSolo && !resetExtraChairsConfirmed) {
					setConfirmWarning(true);
					showToast(
						"Подтвердите архивацию дополнительных кресел перед переходом к личной практике",
						"warning",
					);
					return;
				}
				onConfirm(confirmingPreset, {
					confirmResetExtraChairs: isDownsizingToSolo ? resetExtraChairsConfirmed : true,
					applySchedule,
					hideUnlistedModules,
				});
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
						label: isApplying ? "Применение" : "Подтвердить и применить",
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

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-3" data-testid="scale-preset-diff-panel">
							<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1.5">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Что изменится
								</div>
								<ul className="m-0 pl-4 list-disc space-y-1 text-xs text-[var(--ink-muted)] leading-snug">
									{previewPlan.changedItems.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							</div>
							<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-1.5">
								<div className="text-xs font-semibold text-[var(--ink)]">
									Что останется нетронутым
								</div>
								<ul className="m-0 pl-4 list-disc space-y-1 text-xs text-[var(--ink-muted)] leading-snug">
									{previewPlan.untouchedItems.map((item) => (
										<li key={item}>{item}</li>
									))}
								</ul>
							</div>
						</div>

						<div className="space-y-1">
							<DenteCheckbox
								label="Применить рекомендованный график шаблона"
								checked={applySchedule}
								onChange={(e) => setApplySchedule(e.target.checked)}
								className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-[var(--ink)] min-h-[44px]"
								data-testid="checkbox-apply-recommended-schedule"
							/>
							<DenteCheckbox
								label="Скрыть модули вне шаблона (данные сохранятся)"
								checked={hideUnlistedModules}
								onChange={(e) => setHideUnlistedModules(e.target.checked)}
								className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-[var(--ink)] min-h-[44px]"
								data-testid="checkbox-hide-unlisted-modules"
							/>
						</div>

						{isDownsizingToSolo && (
							<div
								className={[
									"p-3.5 rounded-xl border space-y-2.5 transition-colors",
									confirmWarning
										? "border-[var(--bad-fg)] bg-[var(--bad-bg)]"
										: "border-[var(--warn-fg)]/40 bg-[var(--warn-bg)]",
								].join(" ")}
							>
								<div className="flex items-start gap-2">
									<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" />
									<div className="text-xs text-[var(--ink)] leading-relaxed">
										<strong className="font-semibold">
											Переход к личной практике:
										</strong>{" "}
										если в расписании сейчас активно больше одного кресла, лишние
										кресла будут переведены в архив (история визитов сохранится).
										Число кресел можно вернуть позже.
									</div>
								</div>
								<DenteCheckbox
									label="Подтверждаю архивацию дополнительных кресел при переключении"
									checked={resetExtraChairsConfirmed}
									onChange={(e) => {
										setResetExtraChairsConfirmed(e.target.checked);
										if (e.target.checked) setConfirmWarning(false);
									}}
									className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-[var(--ink)] min-h-[44px]"
									data-testid="checkbox-confirm-reset-chairs"
								/>
							</div>
						)}
					</div>
				</ResponsiveModalSurface>
			);
		},
	);

SovereignPresetConfirmModal.displayName = "SovereignPresetConfirmModal";
