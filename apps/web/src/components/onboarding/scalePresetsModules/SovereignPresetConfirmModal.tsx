import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { useWorkspaceProfileStore } from "../../../hooks/useWorkspaceProfile";
import { buildNonDestructivePresetPlan } from "../../../lib/clinicProfileCatalog";
import { DenteButton, DenteCheckbox, ResponsiveModalSurface } from "../../ui";
import type { ExtraChairsConflictDetails } from "./scalePresetsStoreApplier";
import type {
	SovereignPresetDefinition,
	SovereignPresetId,
} from "./scalePresetsTypesAndConstants";

export interface ScalePresetApplyOptions {
	readonly confirmResetExtraChairs: boolean;
	readonly deactivateExtraChairs: boolean;
	readonly applySchedule: boolean;
	readonly hideUnlistedModules: boolean;
}

export interface SovereignPresetConfirmModalProps {
	readonly confirmingPreset: SovereignPresetDefinition | null;
	readonly currentPresetId?: SovereignPresetId | null | undefined;
	readonly extraChairsConflict?: ExtraChairsConflictDetails | null | undefined;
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
			extraChairsConflict = null,
			isApplying,
			onClose,
			onConfirm,
		}) => {
			const isDownsizingToSolo =
				confirmingPreset?.id === "solo_doctor" &&
				currentPresetId !== undefined &&
				currentPresetId !== "solo_doctor";

			const workspaceFlags = useWorkspaceProfileStore();
			const [deactivateExtraChairs, setDeactivateExtraChairs] =
				useState<boolean>(false);
			const [applySchedule, setApplySchedule] = useState<boolean>(false);
			const [hideUnlistedModules, setHideUnlistedModules] = useState<boolean>(false);

			useEffect(() => {
				setDeactivateExtraChairs(false);
				setApplySchedule(false);
				setHideUnlistedModules(false);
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
				if (extraChairsConflict) {
					onConfirm(confirmingPreset, {
						confirmResetExtraChairs: true,
						deactivateExtraChairs: true,
						applySchedule,
						hideUnlistedModules,
					});
					return;
				}
				const shouldDeactivate = isDownsizingToSolo && deactivateExtraChairs;
				onConfirm(confirmingPreset, {
					confirmResetExtraChairs: shouldDeactivate,
					deactivateExtraChairs: shouldDeactivate,
					applySchedule,
					hideUnlistedModules,
				});
			};

			const handleKeepExtraChairsActive = () => {
				setDeactivateExtraChairs(false);
				onConfirm(confirmingPreset, {
					confirmResetExtraChairs: false,
					deactivateExtraChairs: false,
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
					title={
						extraChairsConflict
							? "Подтвердите архивацию лишних кресел"
							: `Переключить формат: ${confirmingPreset.title}`
					}
					subtitle={confirmingPreset.subtitle}
					cancelLabel="Отмена"
					primaryAction={{
						label: isApplying
							? "Применяем"
							: extraChairsConflict
								? "Подтвердить архивацию кресел"
								: "Подтвердить и применить",
						onClick: handleConfirmClick,
						loading: isApplying,
						variant: "primary",
					}}
				>
					<div className="space-y-4">
						{extraChairsConflict ? (
							<div
								className="p-3.5 rounded-xl border border-[var(--warn-fg)] bg-[var(--warn-bg)] space-y-3"
								data-testid="scale-preset-extra-chairs-conflict"
							>
								<div className="flex items-start gap-2.5">
									<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
									<div className="text-xs text-[var(--ink)] leading-relaxed space-y-1">
										<p className="m-0 font-semibold">{extraChairsConflict.message}</p>
										<p className="m-0 text-[var(--ink-muted)]">
											Сейчас активно кресел: {extraChairsConflict.activeChairsCount}. Для профиля
											«{confirmingPreset.title}» обычно хватает {extraChairsConflict.targetChairLimit}.
											История визитов сохранится в любом случае.
										</p>
									</div>
								</div>
								{extraChairsConflict.extraChairs.length > 0 && (
									<div className="space-y-1">
										<div className="text-xs font-semibold text-[var(--ink)]">
											Будут переведены в архив:
										</div>
										<ul
											className="m-0 pl-4 list-disc space-y-1 text-xs text-[var(--ink)]"
											data-testid="extra-chairs-conflict-list"
										>
											{extraChairsConflict.extraChairs.map((chair) => (
												<li key={chair.id}>{chair.name}</li>
											))}
										</ul>
									</div>
								)}
								<DenteButton
									type="button"
									variant="secondary"
									onClick={handleKeepExtraChairsActive}
									disabled={isApplying}
									className="w-full max-md:min-h-[44px]"
									data-testid="btn-keep-extra-chairs-active"
								>
									Оставить кресла активными
								</DenteButton>
							</div>
						) : (
							<>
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
											{isDownsizingToSolo && deactivateExtraChairs && (
												<li>Лишние активные кресла перейдут в архив</li>
											)}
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
									<div className="p-3.5 rounded-xl border border-[var(--warn-fg)] bg-[var(--warn-bg)] space-y-2.5 transition-colors">
										<div className="flex items-start gap-2">
											<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0 mt-0.5" aria-hidden="true" />
											<div className="text-xs text-[var(--ink)] leading-relaxed">
												<strong className="font-semibold">
													Дополнительные кресла:
												</strong>{" "}
												по умолчанию все текущие кресла останутся активными. Переводите
												лишние кресла в архив только если они больше не используются
												(история визитов сохранится).
											</div>
										</div>
										<DenteCheckbox
											label="Перевести лишние кресла в архив при переключении"
											checked={deactivateExtraChairs}
											onChange={(e) => setDeactivateExtraChairs(e.target.checked)}
											className="flex items-center gap-2.5 cursor-pointer select-none text-xs text-[var(--ink)] min-h-[44px]"
											data-testid="checkbox-confirm-reset-chairs"
										/>
									</div>
								)}
							</>
						)}
					</div>
				</ResponsiveModalSurface>
			);
		},
	);

SovereignPresetConfirmModal.displayName = "SovereignPresetConfirmModal";
