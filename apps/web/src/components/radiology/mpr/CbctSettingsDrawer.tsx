/**
 * CbctSettingsDrawer.tsx — 1-level CBCT Doctor Preferences Modal ("Настройки КТ").
 * Persists default W/L, sharpness, color scheme, cross-section count/step, OPG layer,
 * preferred implant system, safety margin, and overlays/rulers visibility.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
	DenteButton,
	DenteCheckbox,
	DenteSelect,
	DenteSlider,
	ResponsiveModalSurface,
} from "../../ui";
import {
	CBCT_INTERPOLATION_METHODS,
	loadDoctorCbctSettings,
	resetDoctorCbctSettings,
	saveDoctorCbctSettings,
	type CbctSettingsCrossSectionCount,
	type CbctSettingsCrossSectionStepMm,
	type CbctSettingsDefaultPresetId,
	type DoctorCbctDefaultSettings,
} from "../cbctLutMath";
import type { CbctVoxelVolume } from "../cbctMprMath";
import { computeAdaptiveTissueLevels } from "./cbctHistogramLevels";
import { CbctWindowHistogramControl, resolveAdaptiveWindowBounds } from "./windowPanel";
import { CLINICAL_IMPLANT_BRANDS } from "./workspaces/implant/implantCatalog";

export interface CbctSettingsDrawerProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onApplySaved: (saved: DoctorCbctDefaultSettings) => void;
	readonly volume?: CbctVoxelVolume | null | undefined;
}

const PRESET_OPTIONS: ReadonlyArray<{ readonly id: CbctSettingsDefaultPresetId; readonly label: string }> = [
	{ id: "full_range", label: "Весь диапазон" },
	{ id: "bone", label: "Кость" },
	{ id: "teeth", label: "Зубы" },
	{ id: "soft", label: "Мягкие ткани" },
	{ id: "airway", label: "Дых. пути" },
	{ id: "metal", label: "Металл" },
	{ id: "endo", label: "Эндо" },
	{ id: "sinus", label: "Пазухи" },
	{ id: "mip", label: "MIP" },
];

const COLOR_SCHEME_OPTIONS = [
	{ id: "grayscale", label: "Ч/Б (Рентген)" },
	{ id: "warm_bone", label: "Тёплая кость" },
	{ id: "enamel_dentin", label: "Эмаль и дентин" },
	{ id: "bone_density", label: "Цвет по плотности" },
] as const;

const SECTION_COUNTS: readonly CbctSettingsCrossSectionCount[] = [4, 6, 9, 12, 16];
const SECTION_STEPS: readonly CbctSettingsCrossSectionStepMm[] = [1.0, 1.5, 2.0];
const SETTINGS_HISTOGRAM_MAX_SAMPLES = 65_536;

export const CbctSettingsDrawer: React.FC<CbctSettingsDrawerProps> = ({
	isOpen,
	onClose,
	onApplySaved,
	volume,
}) => {
	const [draft, setDraft] = useState<DoctorCbctDefaultSettings>(() => loadDoctorCbctSettings());
	const wasOpenRef = useRef<boolean>(isOpen);

	useEffect(() => {
		if (isOpen && !wasOpenRef.current) {
			setDraft(loadDoctorCbctSettings());
		}
		wasOpenRef.current = isOpen;
	}, [isOpen]);

	const adaptiveLevels = useMemo(() => {
		if (!isOpen || !volume?.data || volume.isDisposed || volume.data.length === 0) return null;
		return computeAdaptiveTissueLevels(volume.data, {
			dimensions: volume.dimensions,
			maxSamples: SETTINGS_HISTOGRAM_MAX_SAMPLES,
		});
	}, [isOpen, volume]);

	if (!isOpen) return null;

	const sliderBounds = resolveAdaptiveWindowBounds(adaptiveLevels, draft.windowWidth, draft.windowLevel);
	const isUnsignedScale = Boolean(adaptiveLevels && adaptiveLevels.min >= 0 && adaptiveLevels.max > 500);
	const windowUnit = isUnsignedScale ? undefined : "HU";

	const handleCancel = () => {
		setDraft(loadDoctorCbctSettings());
		onClose();
	};

	const handleSave = () => {
		const saved = saveDoctorCbctSettings(draft);
		onApplySaved(saved);
		onClose();
	};

	const handleReset = () => {
		const reset = resetDoctorCbctSettings();
		setDraft(reset);
	};

	const presetSelectOptions = PRESET_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
	const colorSchemeOptions = COLOR_SCHEME_OPTIONS.map((o) => ({ value: o.id, label: o.label }));
	const interpolationSelectOptions = CBCT_INTERPOLATION_METHODS.map((m) => ({
		value: m.id,
		label:
			m.id === "catmull_rom"
				? "Кубическая интерполяция (высокая чёткость)"
				: m.id === "b_spline"
					? "Мягкое подавление шума"
					: "Базовое сглаживание",
	}));
	const sectionCountOptions = SECTION_COUNTS.map((cnt) => ({
		value: String(cnt),
		label: `${cnt} срезов`,
	}));
	const sectionStepOptions = SECTION_STEPS.map((st) => ({
		value: String(st),
		label: `${st.toFixed(1).replace(".", ",")} мм`,
	}));
	const implantBrandOptions = Object.values(CLINICAL_IMPLANT_BRANDS).map((b) => ({
		value: b.key,
		label: b.name,
	}));

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleCancel}
			title="Настройки КТ"
			size="lg"
			testId="cbct-settings-modal"
			footer={
				<div className="w-full flex flex-wrap items-center justify-between gap-3">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						<span>Сбросить по умолчанию</span>
					</DenteButton>

					<div className="flex items-center gap-3">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={handleCancel}
						>
							Отмена
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							onClick={handleSave}
							data-testid="cbct-settings-save-btn"
						>
							Сохранить
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-4 text-sm">
				<section className="space-y-2.5">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Окно и качество изображения</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Стартовый пресет"
							value={draft.defaultPreset ?? "teeth"}
							options={presetSelectOptions}
							onChange={(val) => {
								const found = PRESET_OPTIONS.find((o) => o.id === val);
								if (found) setDraft((p) => ({ ...p, defaultPreset: found.id }));
							}}
						/>

						<DenteSelect
							label="Цветовая схема снимка"
							value={draft.colorMap ?? "grayscale"}
							options={colorSchemeOptions}
							onChange={(val) => setDraft((p) => ({ ...p, colorMap: val }))}
						/>
					</div>

					<CbctWindowHistogramControl
						volume={volume}
						levels={adaptiveLevels}
						windowWidth={draft.windowWidth}
						windowLevel={draft.windowLevel}
						onChangeWindow={(nextWidth, nextLevel) =>
							setDraft((p) => ({ ...p, windowWidth: nextWidth, windowLevel: nextLevel }))
						}
						testId="cbct-settings-histogram"
					/>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSlider
							label="Ширина"
							min={sliderBounds.wwMin}
							max={sliderBounds.wwMax}
							step={sliderBounds.wwStep}
							value={draft.windowWidth}
							unit={windowUnit}
							onChange={(val) => setDraft((p) => ({ ...p, windowWidth: val }))}
							testId="cbct-settings-slider-ww"
						/>

						<DenteSlider
							label="Уровень"
							min={sliderBounds.wlMin}
							max={sliderBounds.wlMax}
							step={sliderBounds.wlStep}
							value={draft.windowLevel}
							unit={windowUnit}
							onChange={(val) => setDraft((p) => ({ ...p, windowLevel: val }))}
							testId="cbct-settings-slider-wl"
						/>

						<DenteSlider
							label="Резкость"
							min={0}
							max={1}
							step={0.05}
							value={draft.sharpenAmount ?? 0.25}
							unit="%"
							formatValue={(val) => String(Math.round(val * 100))}
							onChange={(val) => setDraft((p) => ({ ...p, sharpenAmount: val }))}
							testId="cbct-settings-slider-sharpen"
						/>

						<DenteSlider
							label="Гамма"
							min={0.4}
							max={2.4}
							step={0.05}
							value={draft.gamma}
							formatValue={(val) => val.toFixed(2).replace(".", ",")}
							onChange={(val) => setDraft((p) => ({ ...p, gamma: val }))}
							testId="cbct-settings-slider-gamma"
						/>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Реконструкция и кросс-секции</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Детализация срезов"
							value={draft.interpolationMethod ?? "catmull_rom"}
							options={interpolationSelectOptions}
							onChange={(val) => {
								const found = CBCT_INTERPOLATION_METHODS.find((m) => m.id === val);
								if (found) {
									setDraft((p) => ({
										...p,
										interpolationMethod: found.id,
									}));
								}
							}}
						/>

						<DenteSelect
							label="Кросс-секций в серии"
							value={String(draft.crossSectionCount ?? 9)}
							options={sectionCountOptions}
							onChange={(val) => {
								const num = Number(val);
								const found = SECTION_COUNTS.find((cnt) => cnt === num);
								if (found !== undefined) {
									setDraft((p) => ({ ...p, crossSectionCount: found }));
								}
							}}
						/>

						<DenteSelect
							label="Шаг кросс-секций"
							value={String(draft.crossSectionStepMm ?? 1.5)}
							options={sectionStepOptions}
							onChange={(val) => {
								const num = Number(val);
								const found = SECTION_STEPS.find((st) => st === num);
								if (found !== undefined) {
									setDraft((p) => ({ ...p, crossSectionStepMm: found }));
								}
							}}
						/>

						<DenteSlider
							label="Толщина слоя ОПТГ"
							min={1}
							max={25}
							step={0.5}
							value={draft.panoThicknessMm}
							unit="мм"
							formatValue={(val) => val.toFixed(1).replace(".", ",")}
							onChange={(val) => setDraft((p) => ({ ...p, panoThicknessMm: val }))}
						/>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Имплантация и отступ</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteSelect
							label="Предпочитаемая система имплантатов"
							value={draft.preferredImplantBrand ?? ""}
							placeholder="Не выбрана"
							options={implantBrandOptions}
							onChange={(val) => setDraft((p) => ({ ...p, preferredImplantBrand: val }))}
						/>

						<DenteSlider
							label="Безопасный отступ"
							min={1.0}
							max={4.0}
							step={0.5}
							value={draft.implantSafetyMarginMm ?? 2.0}
							unit="мм"
							formatValue={(val) => val.toFixed(1).replace(".", ",")}
							onChange={(val) => setDraft((p) => ({ ...p, implantSafetyMarginMm: val }))}
						/>
					</div>
				</section>

				<section className="space-y-2.5 border-t border-[var(--line)] pt-3">
					<h3 className="text-xs font-semibold text-[var(--ink)]">Разметка и отображение</h3>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteCheckbox
							label="Показывать миллиметровые линейки"
							checked={draft.showScaleRulers ?? true}
							onCheckedChange={(checked) => setDraft((p) => ({ ...p, showScaleRulers: checked }))}
						/>
						<DenteCheckbox
							label="Показывать контуры и оси срезов"
							checked={draft.showOverlays ?? true}
							onCheckedChange={(checked) => setDraft((p) => ({ ...p, showOverlays: checked }))}
						/>
					</div>
				</section>
			</div>
		</ResponsiveModalSurface>
	);
};
